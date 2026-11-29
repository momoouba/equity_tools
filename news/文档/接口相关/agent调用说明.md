# agent 调用说明

用另行交付的调用凭证访问下面的地址，可以读取系统里已经算好的可比公司和盈利预测。凭证不写在本文里。

所有地址都以这个根路径开头：

```text
https://news.gf-dsai.com/api/integrations/agent/v1
```

成功时 HTTP 200，正文是：

```json
{ "success": true, "data": {} }
```

失败时正文是：

```json
{ "success": false, "message": "原因" }
```

查询参数和请求体只能使用本文列出的字段。多出来的字段会返回 400。

排错时可以带请求头 `X-Request-Id`（字母、数字、下划线、连字符，最长 64）。响应头会原样带回；不传则由服务端生成。把这个值交给管理员即可定位这次调用。

## 1. 换票

```http
POST https://news.gf-dsai.com/api/integrations/agent/v1/token
Content-Type: application/json
```

```json
{
  "client_id": "另行交付的调用方 ID",
  "client_secret": "另行交付的密钥"
}
```

成功时 `data`：

| 字段 | 含义 |
| --- | --- |
| `access_token` | 后续请求使用的令牌 |
| `token_type` | 固定为 `Bearer` |
| `expires_in` | 有效秒数，为 3600 |
| `scopes` | 当前为 `competitor:read`、`valuation:read` |

令牌到期后，用同一对凭证再请求一次这个地址。密钥不要放进查询参数。

## 2. 之后的每个请求

```http
Authorization: Bearer {access_token}
```

## 3. 查项目

投前：

```http
GET https://news.gf-dsai.com/api/integrations/agent/v1/subjects?stage=pre&page=1&pageSize=20
```

投后把 `stage` 换成 `post`。

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `stage` | 是 | `pre` 投前项目，`post` 被投企业 |
| `keyword` | 否 | 名称、简称、编号或统一社会信用代码 |
| `page` | 否 | 从 1 开始，默认 1 |
| `pageSize` | 否 | 默认 20，最大 50 |

`data` 含 `list`、`total`、`page`、`pageSize`、`stage`。`list` 每一条：

| 字段 | 含义 |
| --- | --- |
| `id` | 主体 id，查可比公司时放进路径 |
| `stage` | `pre` 或 `post` |
| `name` | 企业全称 |
| `project_abbreviation` | 简称，可能为 null |
| `unified_credit_code` | 统一社会信用代码，可能为 null |
| `competitor_run_id` | 最近一次成功的竞品分析。没有则为 null |
| `competitor_run_finished_at` | 该次跑批完成时间。没有则为 null |
| `valuation_case_id` | 估值案件 id，查盈利预测时放进路径。没有则为 null |
| `latest_version_id` | 最新已保存估值版本。没有则为 null |
| `latest_version_no` | 最新已保存版本号。没有则为 null |

`competitor_run_id` 为 null 时，下面的可比公司列表会是空的。`valuation_case_id` 为 null 时，还没有可查的盈利预测。

## 4. 查可比公司

```http
GET https://news.gf-dsai.com/api/integrations/agent/v1/competitor/subjects/{stage}/{id}/comparables
```

`stage` 和 `id` 用上一步的值。这个地址不接受查询参数。

`data`：

| 字段 | 含义 |
| --- | --- |
| `source` | 固定 `system_run`，表示系统竞品分析跑出的结果 |
| `stage` | `pre` 或 `post` |
| `subject_id` | 请求的主体 id |
| `name` | 企业全称 |
| `unified_credit_code` | 统一社会信用代码 |
| `run_id` | 本次列表对应的竞品分析。没有成功跑批则为 null |
| `run_subject_id` | 跑批实际挂在的主体。与请求的 `id` 不同时，表示按信用代码对到了另一条更新的成功跑批 |
| `message` | 列表为空时的原因，有数据时多为 null |
| `notice` | 这是系统跑出的可比公司。报告若改用立项会名单，由调用方自行决定，本接口不接收该选择 |
| `list` | 可比公司 |

`list` 里每一家：

| 字段 | 含义 |
| --- | --- |
| `name` | 公司名称 |
| `unified_credit_code` | 统一社会信用代码 |
| `stock_code` | 股票代码。解析不到则为 null |
| `listing_market` | 上市市场，如 `sse`、`szse`、`bse`、`neeq` |
| `relevance_score` | 相关度 |
| `selectable` | true 表示能解析成可进入境内上市可比池的代码 |
| `disabled_reason` | 不能进池的原因。没有代码或属于港美股时仍会返回该公司，`selectable` 为 false |

`selectable` 表示能否进入境内上市可比池，不是估值案件里已经勾选的公司。

## 5. 查盈利预测

```http
GET https://news.gf-dsai.com/api/integrations/agent/v1/valuation/cases/{valuation_case_id}/forecast
```

不带参数时返回该案件最新已保存版本。要看历史存档：

```http
GET https://news.gf-dsai.com/api/integrations/agent/v1/valuation/cases/{valuation_case_id}/forecast?version_id={latest_version_id}
```

只接受查询参数 `version_id`，使用主体列表或上次返回里的已保存版本 id。

`data`：

| 字段 | 含义 |
| --- | --- |
| `case_id` | 估值案件 id |
| `subject_name` | 主体名称 |
| `version` | 已保存版本。尚未保存时为 null。有版本时含 `id`、`version_no`、`remark`、`saved_at` |
| `money_unit` | 固定 `yuan`。`lines` 里的金额单位是元 |
| `revenue_growth_unit` | 固定 `ratio`。`revenue_growth` 是比例，`0.2` 表示增长 20% |
| `lines` | 预测利润表，按预测年排列 |
| `conclusion` | 短结论，单位亿元（`unit` 为 `yi`）。没有则为 null |
| `message` | 无数据时的说明。尚未保存版本时为「尚未保存估值版本」；该版本没有预测快照时为「该版本没有盈利预测快照」 |
| `notice` | 这份预测对应该版本测算时进池的可比公司，与当前竞品分析名单或立项会名单可能不是同一套 |

`lines` 每一行：`fiscal_year`、`revenue`、`cogs`、`gross_profit`、`selling`、`admin`、`rd`、`operating_profit`、`net_income`、`revenue_growth`。

`conclusion` 在有结果时包含：

| 字段 | 含义 |
| --- | --- |
| `unit` | `yi`，亿元 |
| `market_ps` | 市场法 PS，含 `low`、`increment`、`high` |
| `market_pe` | 市场法 PE，结构同上 |
| `market_ps_ntm` | 市场法 PS（NTM），结构同上 |
| `market_pe_ntm` | 市场法 PE（NTM），结构同上 |
| `dcf` | DCF 区间。单情景时含 `low`、`increment`、`high`；双情景时为 `ma`（并购预期）和 `ipo`（上市预期），各自含这三个字段 |

案件存在但从未保存版本时仍是 HTTP 200，`lines` 为空，`conclusion` 为 null。

## 建议顺序

1. `POST .../token`，记下 `access_token` 和过期时间。
2. `GET .../subjects?stage=pre` 或 `stage=post`，按名称或信用代码找到项目。
3. `competitor_run_id` 有值时，请求该主体的 `/comparables`。
4. `valuation_case_id` 有值时，请求该案件的 `/forecast`。
5. 报告中的可比公司，在立项会名单和这里的 `source=system_run` 之间选一套。盈利预测使用这里返回的已保存结果。

## 出错时

| HTTP | `message` 常见内容 | 处理 |
| --- | --- | --- |
| 400 | 不支持的查询参数、不支持的字段、`stage` 不对、主体 id 无效、不返回草稿 | 只保留本文列出的字段；盈利预测改用已保存的 `version_id` |
| 401 | 凭证无效、缺少访问令牌、访问令牌无效或已过期 | 重新换票。换票仍是 401 时，向管理员确认凭证 |
| 403 | 来源地址不在白名单、缺少权限 | 从允许的网络出口调用，或请管理员检查这张凭证 |
| 404 | 记录不存在、案件不存在、版本不存在 | 回到主体列表核对 `id`、`valuation_case_id`、`latest_version_id` |
| 500 | 查询失败、鉴权失败 | 把响应头 `X-Request-Id` 交给管理员 |
