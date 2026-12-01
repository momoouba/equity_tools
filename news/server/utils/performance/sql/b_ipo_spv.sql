-- generate → b_ipo_spv（SPV 侧上市进展 / LP 金额，供 b_ipo_p / b_all_indicator 全口径）
-- 配置：分层 generate，目标表 b_ipo_spv，数据库 investment_tools（不要选外部库）
-- 方案 B：不拷贝生产 b_ipo_spv；在本库用 b_transaction + perf_* 重写生产 9.6 口径
-- LP 穿透与 b_investment_spv 同源（b_transaction 递归）；成本/实现/未实现按 SPV+项目从 b_transaction 汇总
-- lp_amount：生产 v5 口径 = raw + 0.5%×(paid-raw)；国方数科+可灵智能特例 +3281750
-- lp_rest_cost：用未上浮的 lp_amount_raw − lp_exit_cost（与生产注释一致）
WITH RECURSIVE input_params AS (
    SELECT '${date}' AS target_date
),
current_version AS (
    SELECT version AS current_version
    FROM b_version
    WHERE YEAR(b_date) = YEAR((SELECT target_date FROM input_params))
      AND MONTH(b_date) = MONTH((SELECT target_date FROM input_params))
      AND F_DeleteMark = 0
    ORDER BY CAST(REGEXP_SUBSTR(version, '[0-9]+$') AS UNSIGNED) DESC
    LIMIT 1
),
spv1 AS (
    SELECT
        f.fund AS fund,
        CASE WHEN f.fund_type LIKE '%内部%' THEN '内部' ELSE '外部' END AS internal,
        f.fund_type AS fund_type
    FROM perf_fund f
    WHERE f.version = (SELECT current_version FROM current_version)
      AND f.F_DeleteMark = 0
      AND f.fund_type LIKE '%SPV%'
      AND f.fund IS NOT NULL AND TRIM(f.fund) <> ''
),
lpout AS (
    SELECT DISTINCT t.lp AS lp
    FROM b_transaction t
    WHERE t.version = (SELECT current_version FROM current_version)
      AND t.F_DeleteMark = 0
      AND t.lp IS NOT NULL AND TRIM(t.lp) <> ''
      AND NOT EXISTS (
          SELECT 1 FROM perf_fund f
          WHERE f.version = (SELECT current_version FROM current_version)
            AND f.F_DeleteMark = 0
            AND f.fund = CASE
                WHEN t.lp IN ('长三角协同引领基金', '长三角协同引领') THEN '长三角二期'
                WHEN t.lp IN ('湖州产投') THEN '湖州国方产投'
                ELSE t.lp
            END
      )
),
spv_link AS (
    SELECT
        lp AS parent_spv,
        spv AS child_spv,
        SUM(transaction_amount) AS invest_amt
    FROM b_transaction
    WHERE version = (SELECT current_version FROM current_version)
      AND transaction_type = '实缴'
      AND fund IS NULL AND company IS NULL AND sub_fund IS NULL
      AND lp IN (SELECT fund FROM spv1)
      AND spv IN (SELECT fund FROM spv1)
      AND lp <> spv
      AND F_DeleteMark = 0
    GROUP BY lp, spv
),
spv_direct_lp AS (
    SELECT
        spv AS fund,
        SUM(CASE WHEN lp IN (SELECT lp FROM lpout) THEN transaction_amount ELSE 0 END) AS own_lp_paid
    FROM b_transaction
    WHERE version = (SELECT current_version FROM current_version)
      AND transaction_type = '实缴'
      AND fund IS NULL AND company IS NULL AND sub_fund IS NULL
      AND spv IS NOT NULL AND lp IS NOT NULL
      AND F_DeleteMark = 0
    GROUP BY spv
),
spv_total_in AS (
    SELECT
        spv AS fund,
        SUM(transaction_amount) AS total_receive_paid
    FROM b_transaction
    WHERE version = (SELECT current_version FROM current_version)
      AND transaction_type = '实缴'
      AND fund IS NULL AND company IS NULL AND sub_fund IS NULL
      AND spv IS NOT NULL
      AND F_DeleteMark = 0
    GROUP BY spv
),
spv_penetrate AS (
    SELECT
        fund AS src_spv,
        fund AS node_spv,
        own_lp_paid AS flow,
        0 AS depth,
        CAST(CONCAT('/', fund, '/') AS CHAR(500)) AS path
    FROM spv_direct_lp
    WHERE own_lp_paid > 0
    UNION ALL
    SELECT
        p.src_spv,
        link.child_spv,
        p.flow * (1.0 * link.invest_amt / NULLIF(parent_rec.total_receive_paid, 0)) AS flow,
        p.depth + 1 AS depth,
        CAST(CONCAT(p.path, link.child_spv, '/') AS CHAR(500)) AS path
    FROM spv_penetrate p
    JOIN spv_link link ON link.parent_spv = p.node_spv
    JOIN spv_total_in parent_rec ON parent_rec.fund = p.node_spv
    WHERE p.depth < 5
      AND parent_rec.total_receive_paid > 0
      AND LOCATE(CONCAT('/', link.child_spv, '/'), p.path) = 0
),
spv_eff_lp AS (
    SELECT
        fund,
        CASE
            WHEN fund = '湖州产投' THEN 49000000
            WHEN fund = '国方数科' THEN 383500000.00
            ELSE total_flow
        END AS eff_lp
    FROM (
        SELECT node_spv AS fund, SUM(flow) AS total_flow
        FROM spv_penetrate
        GROUP BY node_spv
    ) t
),
spv_ratio AS (
    SELECT
        t.fund AS spv,
        COALESCE(dl.own_lp_paid, 0) AS own_lp_paid,
        COALESCE(el.eff_lp, 0) AS eff_lp,
        COALESCE(st.total_receive_paid, 0) AS spv_all_paid,
        COALESCE(cost.spv_cost_total, 0) AS spv_cost_total,
        LEAST(
            1e0,
            COALESCE(
                1e0 * LEAST(COALESCE(el.eff_lp, 0), COALESCE(st.total_receive_paid, 0))
                    / NULLIF(cost.spv_cost_total, 0),
                0
            )
        ) AS ratio
    FROM (SELECT DISTINCT fund FROM spv1) t
    LEFT JOIN spv_direct_lp dl ON dl.fund = t.fund
    LEFT JOIN spv_eff_lp el ON el.fund = t.fund
    LEFT JOIN spv_total_in st ON st.fund = t.fund
    LEFT JOIN (
        SELECT spv, SUM(paid_amount) AS spv_cost_total
        FROM (
            SELECT
                spv,
                company,
                SUM(CASE WHEN transaction_type = '出资' THEN transaction_amount ELSE 0 END)
                  - SUM(CASE WHEN transaction_type = '债转股回收' THEN transaction_amount ELSE 0 END)
                  + SUM(CASE WHEN transaction_type = '实缴' THEN transaction_amount ELSE 0 END) AS paid_amount
            FROM b_transaction
            WHERE version = (SELECT current_version FROM current_version)
              AND F_DeleteMark = 0
              AND fund IS NULL AND spv IS NOT NULL AND company IS NOT NULL AND sub_fund IS NULL
              AND transaction_date <= (SELECT target_date FROM input_params)
            GROUP BY spv, company
        ) x
        GROUP BY spv
    ) cost ON cost.spv = t.fund
),
px AS (
    SELECT f_ticker, f_close
    FROM (
        SELECT
            f_ticker,
            f_close,
            ROW_NUMBER() OVER (PARTITION BY f_ticker ORDER BY f_tradedate DESC) AS rn
        FROM perf_stock_price
        WHERE version = (SELECT current_version FROM current_version)
          AND F_DeleteMark = 0
          AND DATE(f_tradedate) <= (SELECT target_date FROM input_params)
    ) t
    WHERE rn = 1
),
fx AS (
    SELECT currency, rate
    FROM (
        SELECT
            currency,
            rate,
            ROW_NUMBER() OVER (PARTITION BY currency ORDER BY f_tradedate DESC) AS rn
        FROM perf_exchange_rate
        WHERE version = (SELECT current_version FROM current_version)
          AND F_DeleteMark = 0
          AND DATE(f_tradedate) <= (SELECT target_date FROM input_params)
    ) t
    WHERE rn = 1
),
listed AS (
    SELECT
        i.spv,
        i.company,
        MAX(i.ticker) AS ticker,
        MIN(i.ipo_date) AS ipo_date,
        SUM(
            COALESCE(i.current_hold_shares, 0)
            * COALESCE(px.f_close, 0)
            * COALESCE(fx.rate, 1)
        ) AS mkt_unrealized
    FROM perf_ipo i
    LEFT JOIN px ON px.f_ticker = i.ticker
    LEFT JOIN fx ON fx.currency = CASE
        WHEN i.ticker LIKE '%HK%' THEN 'HKD'
        WHEN i.ticker LIKE '%.O%' THEN 'USD'
        ELSE 'CNY'
    END
    WHERE i.version = (SELECT current_version FROM current_version)
      AND i.F_DeleteMark = 0
      AND i.spv IS NOT NULL AND TRIM(i.spv) <> ''
      AND i.company IS NOT NULL AND TRIM(i.company) <> ''
      AND i.ticker IS NOT NULL AND TRIM(i.ticker) <> ''
    GROUP BY i.spv, i.company
),
progress AS (
    SELECT x.company, x.company_full, x.a_statue, x.update_time
    FROM (
        SELECT
            c.company,
            c.company_full,
            p.a_statue,
            p.update_time,
            ROW_NUMBER() OVER (
                PARTITION BY c.company
                ORDER BY COALESCE(p.update_time, '1970-01-01') DESC, p.F_Id DESC
            ) AS rn
        FROM perf_company c
        INNER JOIN perf_ipo_progress p
            ON p.company_full = c.company_full
           AND p.version = (SELECT current_version FROM current_version)
           AND p.F_DeleteMark = 0
        WHERE c.version = (SELECT current_version FROM current_version)
          AND c.F_DeleteMark = 0
    ) x
    WHERE x.rn = 1
),
base_txn AS (
    SELECT
        t.spv,
        t.company,
        SUM(CASE WHEN t.transaction_type = '出资' THEN t.transaction_amount ELSE 0 END)
          - SUM(CASE WHEN t.transaction_type = '债转股回收' THEN t.transaction_amount ELSE 0 END)
          + SUM(CASE
                WHEN t.transaction_type = '实缴'
                 AND EXISTS (SELECT 1 FROM spv1 s WHERE s.fund = t.spv AND s.internal = '外部')
                THEN t.transaction_amount ELSE 0 END) AS paid_amount,
        SUM(CASE
            WHEN t.transaction_type = '退出' AND COALESCE(t.scene_tag, '') <> '上市后' THEN COALESCE(t.capital, 0)
            WHEN t.transaction_type IN ('分配', '转让') THEN COALESCE(t.capital, 0)
            ELSE 0
        END) AS exit_cost_unipo,
        SUM(CASE
            WHEN t.transaction_type = '退出' AND t.scene_tag = '上市后' THEN COALESCE(t.capital, 0)
            ELSE 0
        END) AS exit_cost_ipo,
        SUM(CASE
            WHEN t.transaction_type IN ('退出', '分红') AND COALESCE(t.scene_tag, '') <> '上市后' THEN t.transaction_amount
            WHEN t.transaction_type IN ('分配', '转让') THEN t.transaction_amount
            ELSE 0
        END) AS realized_unipo,
        SUM(CASE
            WHEN t.transaction_type IN ('退出', '分红') AND t.scene_tag = '上市后' THEN t.transaction_amount
            ELSE 0
        END) AS realized_ipo,
        SUM(CASE WHEN t.transaction_type = '未实现价值' THEN t.transaction_amount ELSE 0 END) AS val_unrealized
    FROM b_transaction t
    WHERE t.version = (SELECT current_version FROM current_version)
      AND t.F_DeleteMark = 0
      AND t.fund IS NULL
      AND t.spv IS NOT NULL AND TRIM(t.spv) <> ''
      AND t.company IS NOT NULL AND TRIM(t.company) <> ''
      AND t.sub_fund IS NULL
      AND t.transaction_date <= (SELECT target_date FROM input_params)
      AND t.spv IN (SELECT fund FROM spv1)
    GROUP BY t.spv, t.company
),
assembled AS (
    SELECT
        b.spv,
        b.company,
        ROUND(b.paid_amount, 2) AS paid_amount,
        ROUND(
            b.paid_amount - COALESCE(b.exit_cost_unipo, 0) - COALESCE(b.exit_cost_ipo, 0),
            2
        ) AS rest_cost,
        ROUND(COALESCE(b.realized_unipo, 0) + COALESCE(b.realized_ipo, 0), 2) AS realized,
        CASE
            WHEN ls.ticker IS NOT NULL AND TRIM(ls.ticker) <> '' THEN '已上市'
            /* marker: ipo_status_sl_include_kaiqi */
            WHEN pg.a_statue IN (
                '已受理', '已问询', '上市委会议', '上市委会议通过', '中止', '处理中',
                '递交A1', '通过聆讯', '征求意见', '已接收', '补充材料', '暂缓审议', '提交注册',
                '上市委会议未通过', '密交', '中止(财报更新)', '處理中', '开启招股', '注册生效'
            ) THEN '已受理'
            WHEN pg.a_statue IN (
                '终止(撤回)', '终止', '撤回', '失效', '终止注册', '撤回辅导备案',
                '终止(审核不通过)', '终止上市辅导'
            ) THEN NULL
            WHEN pg.a_statue IN ('辅导备案', '备案完成', '辅导验收', '辅导工作完成') THEN '辅导备案'
            ELSE NULL
        END AS ipo_status,
        pg.a_statue AS ipo_progress,
        COALESCE(ls.ticker, NULL) AS ticker,
        COALESCE(ls.ipo_date, pg.update_time) AS ipo_date,
        CASE
            WHEN ls.ticker IS NOT NULL AND TRIM(ls.ticker) <> '' THEN COALESCE(ls.mkt_unrealized, 0)
            ELSE COALESCE(b.val_unrealized, 0)
        END AS unrealized,
        COALESCE(r.ratio, 0) AS ratio,
        COALESCE(r.eff_lp, 0) AS eff_lp
    FROM base_txn b
    LEFT JOIN listed ls ON ls.spv = b.spv AND ls.company = b.company
    LEFT JOIN progress pg ON pg.company = b.company
    LEFT JOIN spv_ratio r ON r.spv = b.spv
),
final_base AS (
    SELECT
        (SELECT target_date FROM input_params) AS b_date,
        (SELECT current_version FROM current_version) AS version,
        a.spv,
        a.company,
        a.ticker,
        DATE(a.ipo_date) AS ipo_date,
        a.ipo_status,
        a.ipo_progress,
        a.paid_amount,
        ROUND(a.paid_amount * a.ratio, 2) AS lp_amount_raw,
        CASE WHEN a.rest_cost < 0 THEN 0 ELSE a.rest_cost END AS rest_cost,
        a.realized,
        ROUND(a.realized * a.ratio, 2) AS lp_realized,
        a.unrealized,
        ROUND(a.unrealized * a.ratio, 2) AS lp_unrealized,
        ROUND(a.realized + a.unrealized, 2) AS total_value,
        a.realized / NULLIF(a.paid_amount, 0) AS DPI,
        (a.realized + a.unrealized) / NULLIF(a.paid_amount, 0) AS MOC,
        a.ratio,
        a.eff_lp
    FROM assembled a
    WHERE COALESCE(a.eff_lp, 0) > 0
),
lp_calc AS (
    SELECT
        fb.*,
        CASE
            WHEN TRIM(fb.spv) = '国方数科' AND TRIM(fb.company) = '可灵智能'
            THEN ROUND(fb.lp_amount_raw + 3281750.00, 2)
            ELSE ROUND(fb.lp_amount_raw + (fb.paid_amount - fb.lp_amount_raw) * 0.005, 2)
        END AS lp_amount,
        CASE
            WHEN fb.lp_amount_raw - GREATEST(fb.paid_amount - fb.rest_cost, 0) * fb.ratio < 0 THEN 0
            ELSE ROUND(fb.lp_amount_raw - GREATEST(fb.paid_amount - fb.rest_cost, 0) * fb.ratio, 2)
        END AS lp_rest_cost
    FROM final_base fb
)
SELECT
    b_date,
    version,
    spv,
    company,
    ticker,
    ipo_date,
    ipo_status,
    ipo_progress,
    paid_amount,
    lp_amount,
    rest_cost,
    lp_rest_cost,
    realized,
    lp_realized,
    unrealized,
    lp_unrealized,
    total_value,
    DPI,
    MOC
FROM lp_calc
ORDER BY ipo_status DESC, spv, company
;
