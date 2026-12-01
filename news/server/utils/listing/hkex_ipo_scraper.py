# -*- coding: utf-8 -*-
"""
港交所官网公开页面抓取（requests + BeautifulSoup + pandas），用于构造与 hk_ipo_sync 一致的宽表。

说明（重要）：
- 「处理中申请」全量明细（递表/聆讯/失效的完整时间线）港交所**未**提供单一 JSON 接口；
  进度报告页 https://www2.hkexnews.hk/New-Listings/Progress-Report-for-New-Listing-Applications/
  主要是**汇总统计**，不含公司级逐行表。
- 「新上市信息」页（Main Board / GEM）有**静态 HTML 表格**，列：股份代号 / 名称 / 新上市公告 / 招股章程 / 股份配發結果。
  当前页面常无「招股中 / 即将上市 / 新上市」分区表头，故按列推断状态：
  - 有配发结果 PDF → **新上市**（上市日期取配发结果日，无则取公告日）
  - 无配发、有招股章程 → **开启招股**（状态更新日取章程日；上市日期留空，勿把招股日当上市日）
  - 仅有新上市公告 → **即将上市**
- 若页面仍出现分区表头，分区优先；推断作兜底。

港股审核状态口径（与 hk_ipo_sync / 前端筛选项对齐）：
  递交A1 → 通过聆讯 → 开启招股 →（即将上市）→ 新上市；终态含失效/撤回/拒绝/发回。

补充（hk_ipo_sync 合并）：
- `fetch_hkex_listing_application_disclosures` 调用披露易 `titleSearchServlet.do`，
  t1code=91000，t2Gcode=-1（申請版本/整體協調人/聆訊後資料集），category=0；
  聆讯后资料集 → 通过聆讯；申请版本 → 递交A1。
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
from datetime import date, datetime
from io import BytesIO
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd
import requests
from bs4 import BeautifulSoup

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"

# 繁体/英文均可；表格结构一致
URL_MAIN = "https://www2.hkexnews.hk/New-Listings/New-Listing-Information/Main-Board?sc_lang=zh-HK"
URL_GEM = "https://www2.hkexnews.hk/New-Listings/New-Listing-Information/GEM?sc_lang=zh-HK"
URL_SEHK_CONSOLIDATED = "https://www1.hkexnews.hk/app/documents/sehkconsolidatedindex.xlsx"
URL_GEM_CONSOLIDATED = "https://www1.hkexnews.hk/app/documents/gemconsolidatedindex.xlsx"
URL_SEHK_CONSOLIDATED_CN = "https://www1.hkexnews.hk/app/documents/sehkconsolidatedindex_c.xlsx"
URL_GEM_CONSOLIDATED_CN = "https://www1.hkexnews.hk/app/documents/gemconsolidatedindex_c.xlsx"

# 披露易标题类别：申請版本、整體協調人公告及聆訊後資料集（见 /ncms/script/eds/tierone_c.json code 91000）
HKEX_TIER1_LISTING_APPLICATION_MATERIAL = "91000"
HKEX_TIER2_POST_HEARING = "91100"
HKEX_TIER2_APPLICATION_PROOF = "91200"
HKEX_TIER2_COORDINATOR = "91300"
HKEX_TITLE_SEARCH_SERVLET = "https://www1.hkexnews.hk/search/titleSearchServlet.do"


def _hkex_disclosure_session():
    """披露标题检索接口需 Session + Referer；category 须为 0（全部），category=A 且无 stockId 时常返回空。"""
    sess = requests.Session()
    sess.headers.update(
        {
            "User-Agent": UA,
            "Referer": "https://www1.hkexnews.hk/search/titlesearch.xhtml?lang=zh",
            "Accept": "application/json, text/javascript, */*; q=0.01",
            "X-Requested-With": "XMLHttpRequest",
        }
    )
    sess.get("https://www1.hkexnews.hk/search/titlesearch.xhtml?lang=zh", timeout=45)
    return sess


def _parse_listing_disclosure_date(date_time: str) -> str:
    """DATE_TIME 形如 09/12/2024 19:52 → YYYY-MM-DD"""
    s = (date_time or "").strip()
    if not s:
        return ""
    for fmt in ("%d/%m/%Y %H:%M", "%d/%m/%Y"):
        try:
            return datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except Exception:
            continue
    return _norm_ymd(s.split()[0]) if s else ""


def _looks_like_company_name(s: str) -> bool:
    """排除「整體協調人公告－委任」类标题里 '-' 左侧实为文书类别而非发行人名称。"""
    x = (s or "").strip()
    if len(x) < 5:
        return False
    if any(k in x for k in ("有限公司", "股份", "控股", "集团", "集團", "Inc", "Limited", "Liability", "Ltd", "Corp")):
        return True
    return len(x) >= 14


def _company_from_listing_disclosure(title: str, stock_name: str) -> str:
    """标题里常含法定全称（「XXX股份有限公司 - …」）；否则退回股份简称列。"""
    t = (title or "").strip()
    for sep in (" - ", "－", " — ", "—"):
        if sep in t:
            left = t.split(sep, 1)[0].strip()
            if _looks_like_company_name(left):
                return left
    return (stock_name or "").strip()


def _fetch_tier91000_tier2_block(
    sess: requests.Session,
    fd_yyyymmdd: str,
    td_yyyymmdd: str,
    t2code: str,
    row_range: int,
) -> List[Dict[str, Any]]:
    # tiertwo_c.json：91000 下 91100/91200/91300 的 t2Gcode 均为 -1（不是 -2）
    params = {
        "sortDir": "0",
        "sortByOptions": "DateTime",
        "category": "0",
        "market": "SEHK",
        "stockId": "",
        "documentType": "",
        "fromDate": fd_yyyymmdd,
        "toDate": td_yyyymmdd,
        "title": "",
        "searchType": "1",
        "t1code": HKEX_TIER1_LISTING_APPLICATION_MATERIAL,
        "t2Gcode": "-1",
        "t2code": t2code,
        "rowRange": str(row_range),
        "lang": "zh",
    }
    r = sess.get(HKEX_TITLE_SEARCH_SERVLET, params=params, timeout=90)
    r.raise_for_status()
    outer = r.json()
    raw = outer.get("result")
    if raw in (None, "", "null"):
        return []
    return json.loads(raw)


def fetch_hkex_listing_application_disclosures(start_date: str, end_date: str) -> pd.DataFrame:
    """
    拉取「申請版本 / 聆訊後資料集」在区间内的披露记录，映射为 hk_ipo_sync 宽表增量行。

    状态口径：
    - 91100 聆讯后资料集 → 通过聆讯（填写通过聆讯日期）
    - 91200 申请版本 → 递交A1（填写申请日期）
    - 91300 整体协调人公告不写入审核状态（避免噪声）

    同一公司同一日同一状态只保留一条；不同状态可并存（如同日申请版本与聆讯后资料）。
    """
    d0 = date.fromisoformat(start_date[:10])
    d1 = date.fromisoformat(end_date[:10])
    fd = d0.strftime("%Y%m%d")
    td = d1.strftime("%Y%m%d")

    # t2 → (业务状态, 是否写入申请日, 是否写入聆讯日)
    tier2_status = {
        HKEX_TIER2_POST_HEARING: ("通过聆讯", False, True),
        HKEX_TIER2_APPLICATION_PROOF: ("递交A1", True, False),
    }
    row_range = int(os.environ.get("HK_IPO_DISCLOSURE_ROW_RANGE", "1000") or "1000")

    sess = _hkex_disclosure_session()
    by_key: Dict[Tuple[str, str, str], Dict[str, Any]] = {}

    for t2, (status, set_apply, set_hear) in tier2_status.items():
        try:
            rows = _fetch_tier91000_tier2_block(sess, fd, td, t2, row_range)
        except Exception as e:
            print(f"[hkex_ipo_scraper] tier91000 t2={t2} 拉取失败: {e}", file=sys.stderr)
            continue
        for row in rows:
            title = str(row.get("TITLE") or "").strip()
            stock_name = str(row.get("STOCK_NAME") or "").strip()
            stock_code = str(row.get("STOCK_CODE") or "").strip()
            upd = _parse_listing_disclosure_date(str(row.get("DATE_TIME") or ""))
            company = _company_from_listing_disclosure(title, stock_name)
            if not company or not upd:
                continue
            key = (company, upd, status)
            if key in by_key:
                continue
            by_key[key] = {
                "申请日期": upd if set_apply else "",
                "通过聆讯日期": upd if set_hear else "",
                "上市日期": "",
                "申请状态更新日期": upd,
                "申请状态": status,
                "公司全称": company,
                "股票简称": stock_name or (company.split()[0] if company else ""),
                "股票代码": stock_code,
                "板块": "主板",
                "注册地": "",
            }

    out_rows = list(by_key.values())
    if not out_rows:
        return pd.DataFrame(
            columns=[
                "申请日期",
                "通过聆讯日期",
                "上市日期",
                "申请状态更新日期",
                "申请状态",
                "公司全称",
                "股票简称",
                "股票代码",
                "板块",
                "注册地",
            ]
        )
    return pd.DataFrame(out_rows)


def _read_consolidated_xlsx_from_url(url: str, label: str) -> pd.DataFrame:
    """
    先 HTTP 下载再 read_excel(BytesIO)。主板索引 xlsx 体积大，pd.read_excel(url) 在部分容器/弱网
    下易失败且无提示，会导致仅合并 GEM+新上市信息（约 777 行）、递表日 builtRows 极少。
    """
    timeout = int(os.environ.get("HKEX_CONSOLIDATED_DOWNLOAD_TIMEOUT", "120") or "120")
    retries = int(os.environ.get("HKEX_CONSOLIDATED_DOWNLOAD_RETRIES", "3") or "3")
    last_err: Optional[BaseException] = None
    for attempt in range(1, max(1, retries) + 1):
        try:
            resp = requests.get(
                url,
                timeout=max(30, timeout),
                headers={
                    "User-Agent": UA,
                    "Accept": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*",
                },
            )
            resp.raise_for_status()
            n = len(resp.content or b"")
            if n < 800:
                raise ValueError(f"响应过小 {n}B，可能为拦截页")
            return pd.read_excel(BytesIO(resp.content), engine="openpyxl")
        except Exception as e:
            last_err = e
            if attempt < max(1, retries):
                time.sleep(min(10.0, 2.0**attempt))
    print(
        f"[hkex_ipo_scraper] consolidated xlsx 下载失败 label={label} url={url} attempts={retries} last_err={last_err}",
        file=sys.stderr,
    )
    return pd.DataFrame()


def _date_from_hkexnews_pdf_url(url: str) -> str:
    """从 hkexnews PDF 路径解析日期：/sehk/YYYY/MMDD/ 或文件名 YYYYMMDD。"""
    if not url:
        return ""
    m = re.search(r"/sehk/(\d{4})/(\d{4})/", url)
    if m:
        y, mmdd = m.groups()
        return f"{y}-{mmdd[:2]}-{mmdd[2:]}"
    m2 = re.search(r"/(\d{8})\d+\.pdf", url, re.I)
    if m2:
        s = m2.group(1)
        return f"{s[:4]}-{s[4:6]}-{s[6:8]}"
    return ""


def _max_date_from_pdf_urls(urls: List[str]) -> str:
    """多份 PDF 取路径日期最大值。"""
    dates: List[str] = []
    for u in urls:
        d = _date_from_hkexnews_pdf_url(u)
        if d:
            dates.append(d)
    if not dates:
        return ""
    return max(dates)


def _pdf_hrefs_from_td(td) -> List[str]:
    out: List[str] = []
    if td is None:
        return out
    for a in td.find_all("a", href=True):
        h = (a.get("href") or "").strip()
        if h and ".pdf" in h.lower():
            out.append(h)
    return out


def _nli_section_from_text(compact: str) -> str:
    """分区表头 → 规范 section 名；兼容简繁。"""
    if not compact:
        return ""
    if "招股中" in compact or "公開發售" in compact or "公开发售" in compact:
        return "招股中"
    if "即将上市" in compact or "即將上市" in compact:
        return "即将上市"
    if "新股上市" in compact or "新上市" in compact:
        return "新上市"
    return ""


def _nli_status_and_dates(
    section: str,
    ann_date: str,
    prospectus_date: str,
    allotment_date: str,
) -> Tuple[str, str, str]:
    """
    返回 (申请状态, 上市日期, 申请状态更新日期)。
    分区优先；无分区时按列推断。招股章程日不得写入上市日期。
    """
    if section == "招股中" or (not section and prospectus_date and not allotment_date):
        sud = prospectus_date or ann_date
        return "开启招股", "", sud
    if section == "即将上市" or (not section and ann_date and not prospectus_date and not allotment_date):
        sud = ann_date
        return "即将上市", "", sud
    if section == "新上市" or allotment_date:
        list_d = allotment_date or ann_date or prospectus_date
        return "新上市", list_d, list_d
    # 兜底：有章程按开启招股；否则有任何文件日按即将上市
    if prospectus_date:
        return "开启招股", "", prospectus_date or ann_date
    if ann_date:
        return "即将上市", "", ann_date
    return "开启招股", "", ""


def _fetch_table(url: str) -> str:
    r = requests.get(url, timeout=45, headers={"User-Agent": UA, "Accept-Language": "zh-HK,zh;q=0.9,en;q=0.8"})
    r.raise_for_status()
    return r.text


def _norm_ymd(v) -> str:
    if v is None:
        return ""
    s = str(v).strip()
    if not s:
        return ""
    s = s.replace(".", "/").replace("-", "/")
    for fmt in ("%d/%m/%Y", "%Y/%m/%d", "%Y-%m-%d"):
        try:
            return datetime.strptime(s[:10], fmt).strftime("%Y-%m-%d")
        except Exception:
            continue
    # 保底：如果本身就是 YYYY-MM-DD
    if re.match(r"^\d{4}-\d{2}-\d{2}$", str(v).strip()[:10]):
        return str(v).strip()[:10]
    return ""


def _parse_nli_html(html: str, board_label: str) -> List[dict]:
    soup = BeautifulSoup(html, "lxml")
    table = soup.find("table")
    if not table:
        return []

    rows_out: List[dict] = []
    tbody = table.find("tbody") or table
    # 港交所「新上市信息」：现多为无分区扁平表；若仍有分区表头则优先采用。
    current_section = ""
    for tr in tbody.find_all("tr"):
        row_text = tr.get_text(" ", strip=True)
        if row_text:
            compact = row_text.replace(" ", "").replace("\u00a0", "")
            sec = _nli_section_from_text(compact)
            if sec and len(tr.find_all("td")) < 3:
                current_section = sec
                continue

        tds = tr.find_all("td")
        if len(tds) < 3:
            continue
        code = tds[0].get_text(" ", strip=True)
        name_el = tds[1]
        company = name_el.get_text(" ", strip=True) if name_el else ""
        if not code and not company:
            continue

        # GEM/主板无数据时表格仍可能有一行提示语，勿当有效公司
        if company and (
            "沒有相關資料" in company
            or "没有相关资料" in company
            or "No relevant information" in company
            or company.strip() in ("-", "—")
        ):
            continue

        # 列：0代号 1名称 2新上市公告 3招股章程 4股份配發結果（缺列则空）
        ann_urls = _pdf_hrefs_from_td(tds[2] if len(tds) > 2 else None)
        prospectus_urls = _pdf_hrefs_from_td(tds[3] if len(tds) > 3 else None)
        allotment_urls = _pdf_hrefs_from_td(tds[4] if len(tds) > 4 else None)
        # 若列数异常（无独立配发列），不把「全部 PDF 最大日」当作上市日
        ann_date = _max_date_from_pdf_urls(ann_urls)
        prospectus_date = _max_date_from_pdf_urls(prospectus_urls)
        allotment_date = _max_date_from_pdf_urls(allotment_urls)

        row_status, list_date, sud = _nli_status_and_dates(
            current_section, ann_date, prospectus_date, allotment_date
        )
        if not sud and not list_date:
            continue

        rows_out.append(
            {
                "申请日期": "",
                "通过聆讯日期": "",
                "上市日期": list_date,
                "申请状态更新日期": sud or list_date,
                "申请状态": row_status,
                "公司全称": company or "",
                "股票简称": (company.split()[0] if company else "") or "",
                "股票代码": code,
                "板块": board_label,
                "注册地": "",
            }
        )
    return rows_out


def fetch_hkex_nli_dataframe() -> pd.DataFrame:
    """抓取主板 + GEM「新上市信息」表，合并为 DataFrame（列名与 hk_ipo_sync 筛选逻辑一致）。"""
    parts: List[dict] = []
    for url, board in [(URL_MAIN, "主板"), (URL_GEM, "GEM")]:
        html = _fetch_table(url)
        parts.extend(_parse_nli_html(html, board))

    if not parts:
        return pd.DataFrame(
            columns=[
                "申请日期",
                "通过聆讯日期",
                "上市日期",
                "申请状态更新日期",
                "申请状态",
                "公司全称",
                "股票简称",
                "股票代码",
                "板块",
                "注册地",
            ]
        )
    df = pd.DataFrame(parts)
    if len(df) > 1 and "股票代码" in df.columns:
        df = df.drop_duplicates(subset=["股票代码"], keep="first")
    return df


def _fetch_consolidated_index(url: str, board_label: str) -> pd.DataFrame:
    """
    抓取港交所 consolidated index（首次披露索引）并映射为 hk_ipo_sync 兼容列。
    该来源可稳定补充「递交A1」口径。
    """
    raw = _read_consolidated_xlsx_from_url(url, board_label)
    if raw.empty:
        return pd.DataFrame()

    # 英文 / 简繁中文列名；再按位置兜底（避免控制台乱码时误用列）
    cols = list(raw.columns)
    date_candidates = (
        "Date of First Posting",
        "Date of First Submission",
        "首次登载日期",
        "首次登載日期",
    )
    applicant_candidates = ("Applicant", "申请人", "申請人", "Applicant's Name")
    status_candidates = ("Status", "状态", "狀態")
    c_date = next((c for c in date_candidates if c in cols), None) or (cols[0] if len(cols) > 0 else None)
    c_applicant = next((c for c in applicant_candidates if c in cols), None) or (cols[1] if len(cols) > 1 else None)
    c_status = next((c for c in status_candidates if c in cols), None) or (cols[2] if len(cols) > 2 else None)
    if not c_date or not c_applicant:
        return pd.DataFrame()

    out = []
    for _, row in raw.iterrows():
        d = _norm_ymd(row.get(c_date))
        company = str(row.get(c_applicant) or "").strip()
        if not d or not company:
            continue
        st_raw = str(row.get(c_status) or "").strip().lower() if c_status else ""
        status = "失效" if st_raw == "inactive" else "递交A1"
        out.append(
            {
                "申请日期": d,
                "通过聆讯日期": "",
                "上市日期": "",
                "申请状态更新日期": d,
                "申请状态": status,
                "公司全称": company,
                "股票简称": company,
                "股票代码": "",
                "板块": board_label,
                "注册地": "",
            }
        )

    return pd.DataFrame(out)


def fetch_hkex_web_combined_dataframe() -> pd.DataFrame:
    """
    组合港交所公开网页数据：
    - 新上市信息（补开启招股 / 即将上市 / 新上市）
    - consolidated index（补递交A1/失效）
    """
    frames: List[pd.DataFrame] = []
    nli = fetch_hkex_nli_dataframe()
    if nli is not None and not nli.empty:
        frames.append(nli)

    # 优先中文索引（与页面列表显示一致），失败时回退英文索引
    sehk_idx = _fetch_consolidated_index(URL_SEHK_CONSOLIDATED_CN, "主板")
    if sehk_idx is None or sehk_idx.empty:
        sehk_idx = _fetch_consolidated_index(URL_SEHK_CONSOLIDATED, "主板")
    if sehk_idx is None or sehk_idx.empty:
        print(
            "[hkex_ipo_scraper] 警告：主板 consolidated index（中/英）均未拉取到。"
            "递表(A1)将仅剩 GEM；合并行数常≈777、区间内 builtRows 极少。请检查出网与 HKEX_CONSOLIDATED_DOWNLOAD_TIMEOUT。",
            file=sys.stderr,
        )
    if sehk_idx is not None and not sehk_idx.empty:
        frames.append(sehk_idx)

    gem_idx = _fetch_consolidated_index(URL_GEM_CONSOLIDATED_CN, "GEM")
    if gem_idx is None or gem_idx.empty:
        gem_idx = _fetch_consolidated_index(URL_GEM_CONSOLIDATED, "GEM")
    if gem_idx is not None and not gem_idx.empty:
        frames.append(gem_idx)

    if not frames:
        return pd.DataFrame(
            columns=[
                "申请日期",
                "通过聆讯日期",
                "上市日期",
                "申请状态更新日期",
                "申请状态",
                "公司全称",
                "股票简称",
                "股票代码",
                "板块",
                "注册地",
            ]
        )

    df = pd.concat(frames, ignore_index=True)
    # 以「公司+申请状态+板块+申请日期」做轻量去重
    key_cols = [c for c in ["公司全称", "申请状态", "板块", "申请日期"] if c in df.columns]
    if key_cols:
        df = df.drop_duplicates(subset=key_cols, keep="first")
    return df


def fetch_hkex_progress_report_stats() -> Optional[pd.DataFrame]:
    """抓取「新上市申请进度报告」页中的统计表（仅数字汇总，非公司明细）。可选用于核对。"""
    url = "https://www2.hkexnews.hk/New-Listings/Progress-Report-for-New-Listing-Applications/Main-Board?sc_lang=en&p=1"
    html = _fetch_table(url)
    from io import StringIO

    try:
        dfs = pd.read_html(StringIO(html))
    except Exception:
        return None
    if not dfs:
        return None
    return dfs[0]
