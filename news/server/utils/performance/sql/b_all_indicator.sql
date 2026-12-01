-- generate → b_all_indicator（投资组合 / 整体组合指标，含全口径与穿透）
-- 配置：分层 generate，目标表 b_all_indicator，数据库 investment_tools（不要选外部库）
-- 输入：b_investment、b_investment_spv、b_ipo_p、b_ipo_spv、perf_fund（须已生成）
-- 口径对齐生产 9.b_all_indicator：
--   全口径 = 直投 + SPV(LP)；穿透 = 仅直投
--   长条穿透读 b_ipo_p（paid_amount/value）；全口径 _a = 穿透 + b_ipo_spv LP
--   其他：ipo_status IS NULL；在持上市：已上市 AND rest_cost > 1000
-- exec_order 须大于 b_investment / b_investment_spv / b_ipo_spv / b_ipo_p
WITH input_params AS (
    SELECT
        '${date}' AS target_date,
        STR_TO_DATE(CONCAT(DATE_FORMAT('${date}', '%Y-%m'), '-01'), '%Y-%m-%d') AS first_date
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
last_month_version AS (
    SELECT version AS last_month_version
    FROM b_version
    WHERE YEAR(b_date) = YEAR(DATE_SUB((SELECT target_date FROM input_params), INTERVAL 1 MONTH))
      AND MONTH(b_date) = MONTH(DATE_SUB((SELECT target_date FROM input_params), INTERVAL 1 MONTH))
      AND F_DeleteMark = 0
    ORDER BY CAST(REGEXP_SUBSTR(version, '[0-9]+$') AS UNSIGNED) DESC
    LIMIT 1
),
internal_sf AS (
    SELECT DISTINCT TRIM(sub_fund) AS name
    FROM perf_fund
    WHERE version = (SELECT current_version FROM current_version)
      AND F_DeleteMark = 0
      AND sub_fund IS NOT NULL AND TRIM(sub_fund) <> ''
),
internal_sf_lm AS (
    SELECT DISTINCT TRIM(sub_fund) AS name
    FROM perf_fund
    WHERE version = (SELECT last_month_version FROM last_month_version)
      AND F_DeleteMark = 0
      AND sub_fund IS NOT NULL AND TRIM(sub_fund) <> ''
),
cur_inv AS (
    SELECT
        COUNT(DISTINCT CASE WHEN acc_sub > 0 AND transaction_type = '子基金' THEN project END) AS fund_inv,
        SUM(CASE WHEN acc_sub > 0 AND transaction_type = '子基金' THEN COALESCE(acc_sub, 0) ELSE 0 END) AS fund_sub,
        SUM(CASE WHEN acc_paidin > 0 AND transaction_type = '子基金' THEN COALESCE(acc_paidin, 0) ELSE 0 END) AS fund_paidin,
        COUNT(DISTINCT CASE WHEN acc_exit > 0 AND transaction_type = '子基金' THEN project END) AS fund_exit,
        SUM(CASE WHEN acc_exit > 0 AND transaction_type = '子基金' THEN COALESCE(acc_exit, 0) ELSE 0 END) AS fund_exit_amount,
        SUM(CASE WHEN acc_receive > 0 AND transaction_type = '子基金' THEN COALESCE(acc_receive, 0) ELSE 0 END) AS fund_receive,
        SUM(CASE WHEN acc_exit > 0 AND transaction_type = '子基金' THEN COALESCE(change_exit, 0) ELSE 0 END) AS fund_exit_amount_change,
        SUM(CASE WHEN acc_receive > 0 AND transaction_type = '子基金' THEN COALESCE(change_receive, 0) ELSE 0 END) AS fund_receive_change,
        COUNT(DISTINCT CASE WHEN acc_sub > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf i WHERE i.name = b_investment.project) THEN project END) AS fund_inv_w,
        SUM(CASE WHEN acc_sub > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf i WHERE i.name = b_investment.project) THEN COALESCE(acc_sub, 0) ELSE 0 END) AS fund_sub_w,
        SUM(CASE WHEN acc_paidin > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf i WHERE i.name = b_investment.project) THEN COALESCE(acc_paidin, 0) ELSE 0 END) AS fund_paidin_w,
        COUNT(DISTINCT CASE WHEN acc_exit > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf i WHERE i.name = b_investment.project) THEN project END) AS fund_exit_w,
        SUM(CASE WHEN acc_exit > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf i WHERE i.name = b_investment.project) THEN COALESCE(acc_exit, 0) ELSE 0 END) AS fund_exit_amount_w,
        SUM(CASE WHEN acc_receive > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf i WHERE i.name = b_investment.project) THEN COALESCE(acc_receive, 0) ELSE 0 END) AS fund_receive_w,
        SUM(CASE WHEN acc_exit > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf i WHERE i.name = b_investment.project) THEN COALESCE(change_exit, 0) ELSE 0 END) AS fund_exit_amount_change_w,
        SUM(CASE WHEN acc_receive > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf i WHERE i.name = b_investment.project) THEN COALESCE(change_receive, 0) ELSE 0 END) AS fund_receive_change_w,
        COUNT(DISTINCT CASE WHEN acc_sub > 0 AND transaction_type = '直投项目' THEN project END) AS project_inv,
        SUM(CASE WHEN acc_paidin IS NOT NULL AND transaction_type = '直投项目' THEN COALESCE(acc_paidin, 0) ELSE 0 END) AS project_paidin,
        COUNT(DISTINCT CASE WHEN acc_exit > 0 AND transaction_type = '直投项目' THEN project END) AS project_exit,
        SUM(CASE WHEN acc_receive IS NOT NULL AND transaction_type = '直投项目' THEN COALESCE(acc_receive, 0) ELSE 0 END) AS project_receive,
        SUM(CASE WHEN change_receive > 0 AND transaction_type = '直投项目' THEN COALESCE(change_receive, 0) ELSE 0 END) AS project_receive_change,
        /* marker: project_h_direct_dedup_spv_lp — 在持仅直投、按 project 去重 */
        COUNT(DISTINCT CASE WHEN transaction_type = '直投项目' AND COALESCE(acc_paidin, 0) - COALESCE(acc_exit_capital, 0) > 1000 THEN project END) AS project_h,
        SUM(CASE WHEN transaction_type = '直投项目' AND COALESCE(acc_paidin, 0) - COALESCE(acc_exit_capital, 0) > 1000 THEN COALESCE(acc_paidin, 0) - COALESCE(acc_exit_capital, 0) ELSE 0 END) AS rest_cost_h,
        SUM(CASE WHEN transaction_type = '直投项目' AND COALESCE(acc_paidin, 0) - COALESCE(acc_exit_capital, 0) > 1000 THEN COALESCE(unrealized, 0) ELSE 0 END) AS unrealized_h
    FROM b_investment
    WHERE version = (SELECT current_version FROM current_version)
      AND F_DeleteMark = 0
      AND COALESCE(fund, '') <> '国方一期产品'
),
lm_inv AS (
    SELECT
        COUNT(DISTINCT CASE WHEN acc_sub > 0 AND transaction_type = '子基金' THEN project END) AS fund_inv,
        SUM(CASE WHEN acc_sub > 0 AND transaction_type = '子基金' THEN COALESCE(acc_sub, 0) ELSE 0 END) AS fund_sub,
        SUM(CASE WHEN acc_paidin > 0 AND transaction_type = '子基金' THEN COALESCE(acc_paidin, 0) ELSE 0 END) AS fund_paidin,
        COUNT(DISTINCT CASE WHEN acc_exit > 0 AND transaction_type = '子基金' THEN project END) AS fund_exit,
        SUM(CASE WHEN acc_exit > 0 AND transaction_type = '子基金' THEN COALESCE(acc_exit, 0) ELSE 0 END) AS fund_exit_amount,
        SUM(CASE WHEN acc_receive > 0 AND transaction_type = '子基金' THEN COALESCE(acc_receive, 0) ELSE 0 END) AS fund_receive,
        COUNT(DISTINCT CASE WHEN acc_sub > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf_lm i WHERE i.name = b_investment.project) THEN project END) AS fund_inv_w,
        SUM(CASE WHEN acc_sub > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf_lm i WHERE i.name = b_investment.project) THEN COALESCE(acc_sub, 0) ELSE 0 END) AS fund_sub_w,
        SUM(CASE WHEN acc_paidin > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf_lm i WHERE i.name = b_investment.project) THEN COALESCE(acc_paidin, 0) ELSE 0 END) AS fund_paidin_w,
        COUNT(DISTINCT CASE WHEN acc_exit > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf_lm i WHERE i.name = b_investment.project) THEN project END) AS fund_exit_w,
        SUM(CASE WHEN acc_exit > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf_lm i WHERE i.name = b_investment.project) THEN COALESCE(acc_exit, 0) ELSE 0 END) AS fund_exit_amount_w,
        SUM(CASE WHEN acc_receive > 0 AND transaction_type = '子基金' AND NOT EXISTS (SELECT 1 FROM internal_sf_lm i WHERE i.name = b_investment.project) THEN COALESCE(acc_receive, 0) ELSE 0 END) AS fund_receive_w,
        COUNT(DISTINCT CASE WHEN acc_sub > 0 AND transaction_type = '直投项目' THEN project END) AS project_inv,
        SUM(CASE WHEN acc_paidin IS NOT NULL AND transaction_type = '直投项目' THEN COALESCE(acc_paidin, 0) ELSE 0 END) AS project_paidin,
        COUNT(DISTINCT CASE WHEN acc_exit > 0 AND transaction_type = '直投项目' THEN project END) AS project_exit,
        SUM(CASE WHEN acc_receive IS NOT NULL AND transaction_type = '直投项目' THEN COALESCE(acc_receive, 0) ELSE 0 END) AS project_receive,
        COUNT(DISTINCT CASE WHEN transaction_type = '直投项目' AND COALESCE(acc_paidin, 0) - COALESCE(acc_exit_capital, 0) > 1000 THEN project END) AS project_h,
        SUM(CASE WHEN transaction_type = '直投项目' AND COALESCE(acc_paidin, 0) - COALESCE(acc_exit_capital, 0) > 1000 THEN COALESCE(acc_paidin, 0) - COALESCE(acc_exit_capital, 0) ELSE 0 END) AS rest_cost_h,
        SUM(CASE WHEN transaction_type = '直投项目' AND COALESCE(acc_paidin, 0) - COALESCE(acc_exit_capital, 0) > 1000 THEN COALESCE(unrealized, 0) ELSE 0 END) AS unrealized_h
    FROM b_investment
    WHERE version = (SELECT last_month_version FROM last_month_version)
      AND F_DeleteMark = 0
      AND COALESCE(fund, '') <> '国方一期产品'
),
/* marker: spv_ext_lp_from_eff_lp — 有外部LP的SPV：lp_paid(eff_lp)>0 且 fund_paid>0；LP按基金去重 */
spv_has_ext_lp AS (
    SELECT DISTINCT fund
    FROM b_investment_spv
    WHERE version = (SELECT current_version FROM current_version)
      AND F_DeleteMark = 0
      AND COALESCE(fund_type, '') LIKE '%内部%'
      AND COALESCE(lp_paid, 0) > 0
      AND COALESCE(fund_paid, 0) > 0
),
spv_has_ext_lp_lm AS (
    SELECT DISTINCT fund
    FROM b_investment_spv
    WHERE version = (SELECT last_month_version FROM last_month_version)
      AND F_DeleteMark = 0
      AND COALESCE(fund_type, '') LIKE '%内部%'
      AND COALESCE(lp_paid, 0) > 0
      AND COALESCE(fund_paid, 0) > 0
),
cur_spv AS (
    SELECT
        SUM(CASE WHEN COALESCE(s.fund_type, '') LIKE '%内部%' AND s.fund IN (SELECT fund FROM spv_has_ext_lp)
            THEN COALESCE(s.acc_paidin, 0) ELSE 0 END) AS spv_paidin,
        SUM(CASE WHEN COALESCE(s.fund_type, '') LIKE '%内部%' AND s.fund IN (SELECT fund FROM spv_has_ext_lp)
            THEN COALESCE(s.acc_receive, 0) ELSE 0 END) AS spv_receive,
        COALESCE((
            SELECT SUM(x.lp_paid) FROM (
                SELECT s2.fund, MAX(s2.lp_paid) AS lp_paid
                FROM b_investment_spv s2
                WHERE s2.version = (SELECT current_version FROM current_version)
                  AND s2.F_DeleteMark = 0
                  AND COALESCE(s2.fund_type, '') LIKE '%内部%'
                  AND COALESCE(s2.lp_paid, 0) > 0
                  AND COALESCE(s2.fund_paid, 0) > 0
                GROUP BY s2.fund
            ) x
        ), 0) AS lp_paid,
        SUM(CASE WHEN COALESCE(s.fund_type, '') LIKE '%内部%' AND s.fund IN (SELECT fund FROM spv_has_ext_lp)
            THEN COALESCE(s.lp_unrealized, 0) ELSE 0 END) AS lp_unrealized,
        SUM(CASE WHEN COALESCE(s.fund_type, '') LIKE '%内部%' AND s.fund IN (SELECT fund FROM spv_has_ext_lp)
            THEN COALESCE(s.lp_rest_cost, 0) ELSE 0 END) AS lp_rest_cost,
        SUM(CASE WHEN COALESCE(s.fund_type, '') LIKE '%内部%' AND s.fund IN (SELECT fund FROM spv_has_ext_lp)
            THEN COALESCE(s.rest_cost, 0) ELSE 0 END) AS spv_rest_cost
    FROM b_investment_spv s
    WHERE s.version = (SELECT current_version FROM current_version)
      AND s.F_DeleteMark = 0
),
lm_spv AS (
    SELECT
        SUM(CASE WHEN COALESCE(s.fund_type, '') LIKE '%内部%' AND s.fund IN (SELECT fund FROM spv_has_ext_lp_lm)
            THEN COALESCE(s.acc_paidin, 0) ELSE 0 END) AS spv_paidin,
        SUM(CASE WHEN COALESCE(s.fund_type, '') LIKE '%内部%' AND s.fund IN (SELECT fund FROM spv_has_ext_lp_lm)
            THEN COALESCE(s.acc_receive, 0) ELSE 0 END) AS spv_receive,
        COALESCE((
            SELECT SUM(x.lp_paid) FROM (
                SELECT s2.fund, MAX(s2.lp_paid) AS lp_paid
                FROM b_investment_spv s2
                WHERE s2.version = (SELECT last_month_version FROM last_month_version)
                  AND s2.F_DeleteMark = 0
                  AND COALESCE(s2.fund_type, '') LIKE '%内部%'
                  AND COALESCE(s2.lp_paid, 0) > 0
                  AND COALESCE(s2.fund_paid, 0) > 0
                GROUP BY s2.fund
            ) x
        ), 0) AS lp_paid,
        SUM(CASE WHEN COALESCE(s.fund_type, '') LIKE '%内部%' AND s.fund IN (SELECT fund FROM spv_has_ext_lp_lm)
            THEN COALESCE(s.lp_unrealized, 0) ELSE 0 END) AS lp_unrealized,
        SUM(CASE WHEN COALESCE(s.fund_type, '') LIKE '%内部%' AND s.fund IN (SELECT fund FROM spv_has_ext_lp_lm)
            THEN COALESCE(s.lp_rest_cost, 0) ELSE 0 END) AS lp_rest_cost,
        SUM(CASE WHEN COALESCE(s.fund_type, '') LIKE '%内部%' AND s.fund IN (SELECT fund FROM spv_has_ext_lp_lm)
            THEN COALESCE(s.rest_cost, 0) ELSE 0 END) AS spv_rest_cost
    FROM b_investment_spv s
    WHERE s.version = (SELECT last_month_version FROM last_month_version)
      AND s.F_DeleteMark = 0
),
/* marker: ipo_card_from_b_ipo_p_total — 长条全口径与弹窗一致：直接汇总 b_ipo_p.total_*，不再另加 b_ipo_spv */
cur_ipo AS (
    SELECT
        COUNT(DISTINCT CASE WHEN ipo_status = '已上市' THEN project END) AS ipo_num,
        COUNT(DISTINCT CASE WHEN ipo_status = '已上市' AND COALESCE(rest_cost, 0) > 1000 THEN project END) AS ipo_num_h,
        SUM(CASE WHEN ipo_status = '已上市' THEN COALESCE(paid_amount, 0) ELSE 0 END) AS ipo_cost,
        SUM(CASE WHEN ipo_status = '已上市' THEN COALESCE(total_paid_amount, paid_amount, 0) ELSE 0 END) AS ipo_cost_a,
        SUM(CASE WHEN ipo_status = '已上市' THEN COALESCE(value, 0) ELSE 0 END) AS ipo_valuation,
        SUM(CASE WHEN ipo_status = '已上市' THEN COALESCE(total_value, value, 0) ELSE 0 END) AS ipo_valuation_a,
        SUM(CASE WHEN ipo_status = '已上市' AND COALESCE(rest_cost, 0) > 1000 THEN COALESCE(rest_cost, 0) ELSE 0 END) AS ipo_cost_h,
        SUM(CASE WHEN ipo_status = '已上市' AND COALESCE(rest_cost, 0) > 1000
            THEN COALESCE(rest_cost, 0) + COALESCE(lp_rest_cost, 0) ELSE 0 END) AS ipo_cost_h_a,
        SUM(CASE WHEN ipo_status = '已上市' AND COALESCE(rest_cost, 0) > 1000 THEN COALESCE(unrealized, 0) ELSE 0 END) AS ipo_value_h,
        SUM(CASE WHEN ipo_status = '已上市' AND COALESCE(rest_cost, 0) > 1000
            THEN COALESCE(unrealized, 0) + COALESCE(lp_unrealized, 0) ELSE 0 END) AS ipo_value_h_a,
        COUNT(DISTINCT CASE WHEN ipo_status = '辅导备案' THEN project END) AS fd_num,
        SUM(CASE WHEN ipo_status = '辅导备案' THEN COALESCE(paid_amount, 0) ELSE 0 END) AS fd_cost,
        SUM(CASE WHEN ipo_status = '辅导备案' THEN COALESCE(total_paid_amount, paid_amount, 0) ELSE 0 END) AS fd_cost_a,
        SUM(CASE WHEN ipo_status = '辅导备案' THEN COALESCE(value, 0) ELSE 0 END) AS fd_valuation,
        SUM(CASE WHEN ipo_status = '辅导备案' THEN COALESCE(total_value, value, 0) ELSE 0 END) AS fd_valuation_a,
        COUNT(DISTINCT CASE WHEN ipo_status = '已受理' THEN project END) AS sl_num,
        SUM(CASE WHEN ipo_status = '已受理' THEN COALESCE(paid_amount, 0) ELSE 0 END) AS sl_cost,
        SUM(CASE WHEN ipo_status = '已受理' THEN COALESCE(total_paid_amount, paid_amount, 0) ELSE 0 END) AS sl_cost_a,
        SUM(CASE WHEN ipo_status = '已受理' THEN COALESCE(value, 0) ELSE 0 END) AS sl_valuation,
        SUM(CASE WHEN ipo_status = '已受理' THEN COALESCE(total_value, value, 0) ELSE 0 END) AS sl_valuation_a,
        COUNT(DISTINCT CASE WHEN ipo_status IS NULL THEN project END) AS o_num,
        SUM(CASE WHEN ipo_status IS NULL THEN COALESCE(paid_amount, 0) ELSE 0 END) AS o_cost,
        SUM(CASE WHEN ipo_status IS NULL THEN COALESCE(total_paid_amount, paid_amount, 0) ELSE 0 END) AS o_cost_a,
        SUM(CASE WHEN ipo_status IS NULL THEN COALESCE(value, 0) ELSE 0 END) AS o_valuation,
        SUM(CASE WHEN ipo_status IS NULL THEN COALESCE(total_value, value, 0) ELSE 0 END) AS o_valuation_a
    FROM b_ipo_p
    WHERE version = (SELECT current_version FROM current_version)
      AND F_DeleteMark = 0
)
SELECT
    (SELECT target_date FROM input_params) AS b_date,
    (SELECT current_version FROM current_version) AS version,
    COALESCE(c.fund_inv, 0) AS fund_inv,
    COALESCE(l.fund_inv, 0) AS lm_fund_inv,
    COALESCE(c.fund_inv, 0) - COALESCE(l.fund_inv, 0) AS fund_inv_change,
    COALESCE(c.fund_sub, 0) AS fund_sub,
    COALESCE(l.fund_sub, 0) AS lm_fund_sub,
    COALESCE(c.fund_sub, 0) - COALESCE(l.fund_sub, 0) AS fund_sub_change,
    COALESCE(c.fund_paidin, 0) AS fund_paidin,
    COALESCE(l.fund_paidin, 0) AS lm_fund_paidin,
    COALESCE(c.fund_paidin, 0) - COALESCE(l.fund_paidin, 0) AS fund_paidin_change,
    COALESCE(c.fund_exit, 0) AS fund_exit,
    COALESCE(l.fund_exit, 0) AS lm_fund_exit,
    COALESCE(c.fund_exit, 0) - COALESCE(l.fund_exit, 0) AS fund_exit_change,
    COALESCE(c.fund_exit_amount, 0) AS fund_exit_amount,
    COALESCE(l.fund_exit_amount, 0) AS lm_fund_exit_amount,
    COALESCE(c.fund_exit_amount_change, 0) AS fund_exit_amount_change,
    COALESCE(c.fund_receive, 0) AS fund_receive,
    COALESCE(l.fund_receive, 0) AS lm_fund_receive,
    COALESCE(c.fund_receive_change, 0) AS fund_receive_change,
    COALESCE(c.fund_inv_w, 0) AS fund_inv_w,
    COALESCE(l.fund_inv_w, 0) AS lm_fund_inv_w,
    COALESCE(c.fund_inv_w, 0) - COALESCE(l.fund_inv_w, 0) AS fund_inv_change_w,
    COALESCE(c.fund_sub_w, 0) AS fund_sub_w,
    COALESCE(l.fund_sub_w, 0) AS lm_fund_sub_w,
    COALESCE(c.fund_sub_w, 0) - COALESCE(l.fund_sub_w, 0) AS fund_sub_change_w,
    COALESCE(c.fund_paidin_w, 0) AS fund_paidin_w,
    COALESCE(l.fund_paidin_w, 0) AS lm_fund_paidin_w,
    COALESCE(c.fund_paidin_w, 0) - COALESCE(l.fund_paidin_w, 0) AS fund_paidin_change_w,
    COALESCE(c.fund_exit_w, 0) AS fund_exit_w,
    COALESCE(l.fund_exit_w, 0) AS lm_fund_exit_w,
    COALESCE(c.fund_exit_w, 0) - COALESCE(l.fund_exit_w, 0) AS fund_exit_change_w,
    COALESCE(c.fund_exit_amount_w, 0) AS fund_exit_amount_w,
    COALESCE(l.fund_exit_amount_w, 0) AS lm_fund_exit_amount_w,
    COALESCE(c.fund_exit_amount_change_w, 0) AS fund_exit_amount_change_w,
    COALESCE(c.fund_receive_w, 0) AS fund_receive_w,
    COALESCE(l.fund_receive_w, 0) AS lm_fund_receive_w,
    COALESCE(c.fund_receive_change_w, 0) AS fund_receive_change_w,
    COALESCE(c.project_inv, 0) AS project_inv,
    COALESCE(l.project_inv, 0) AS lm_project_inv,
    COALESCE(c.project_inv, 0) - COALESCE(l.project_inv, 0) AS project_inv_change,
    COALESCE(c.project_h, 0) AS project_h,
    COALESCE(l.project_h, 0) AS lm_project_h,
    COALESCE(c.project_h, 0) - COALESCE(l.project_h, 0) AS project_h_change,
    /* 在持剩余成本：直投 + SPV(LP) */
    COALESCE(s.lp_rest_cost, 0) + COALESCE(c.rest_cost_h, 0) AS rest_cost_h,
    COALESCE(ls.lp_rest_cost, 0) + COALESCE(l.rest_cost_h, 0) AS lm_rest_cost_h,
    (COALESCE(s.lp_rest_cost, 0) + COALESCE(c.rest_cost_h, 0))
      - (COALESCE(ls.lp_rest_cost, 0) + COALESCE(l.rest_cost_h, 0)) AS rest_cost_h_change,
    /* 在持剩余成本_穿透：仅直投 */
    COALESCE(c.rest_cost_h, 0) AS rest_cost_h_ct,
    COALESCE(l.rest_cost_h, 0) AS lm_rest_cost_h_ct,
    COALESCE(c.rest_cost_h, 0) - COALESCE(l.rest_cost_h, 0) AS rest_cost_h_change_ct,
    /* 在持剩余价值：直投 + SPV */
    COALESCE(c.unrealized_h, 0) + COALESCE(s.lp_unrealized, 0) AS unrealized_h,
    COALESCE(l.unrealized_h, 0) + COALESCE(ls.lp_unrealized, 0) AS lm_unrealized_h,
    (COALESCE(c.unrealized_h, 0) + COALESCE(s.lp_unrealized, 0))
      - (COALESCE(l.unrealized_h, 0) + COALESCE(ls.lp_unrealized, 0)) AS unrealized_h_change,
    COALESCE(c.unrealized_h, 0) AS unrealized_h_ct,
    COALESCE(l.unrealized_h, 0) AS lm_unrealized_h_ct,
    COALESCE(c.unrealized_h, 0) - COALESCE(l.unrealized_h, 0) AS unrealized_h_change_ct,
    /* 投资金额：全口径=直投+LP；穿透=仅直投 */
    COALESCE(c.project_paidin, 0) + COALESCE(s.lp_paid, 0) AS project_paidin,
    COALESCE(l.project_paidin, 0) + COALESCE(ls.lp_paid, 0) AS lm_project_paidin,
    (COALESCE(c.project_paidin, 0) + COALESCE(s.lp_paid, 0))
      - (COALESCE(l.project_paidin, 0) + COALESCE(ls.lp_paid, 0)) AS project_paidin_change,
    COALESCE(c.project_paidin, 0) AS project_paidin_ct,
    COALESCE(l.project_paidin, 0) AS lm_project_paidin_ct,
    COALESCE(c.project_paidin, 0) - COALESCE(l.project_paidin, 0) AS project_paidin_change_ct,
    COALESCE(c.project_exit, 0) AS project_exit,
    COALESCE(l.project_exit, 0) AS lm_project_exit,
    COALESCE(c.project_exit, 0) - COALESCE(l.project_exit, 0) AS project_exit_change,
    /* 回款：全口径=直投+SPV；穿透=仅直投 */
    COALESCE(c.project_receive, 0) AS project_receive_ct,
    COALESCE(l.project_receive, 0) AS lm_project_receive_ct,
    COALESCE(c.project_receive_change, 0) AS project_receive_change_ct,
    COALESCE(s.spv_paidin, 0) AS spv_paidin,
    COALESCE(ls.spv_paidin, 0) AS lm_spv_paidin,
    COALESCE(s.spv_paidin, 0) - COALESCE(ls.spv_paidin, 0) AS spv_paidin_change,
    COALESCE(s.spv_receive, 0) AS spv_receive,
    COALESCE(ls.spv_receive, 0) AS lm_spv_receive,
    COALESCE(s.spv_receive, 0) - COALESCE(ls.spv_receive, 0) AS spv_receive_change,
    COALESCE(s.spv_receive, 0) + COALESCE(c.project_receive, 0) AS project_receive,
    COALESCE(ls.spv_receive, 0) + COALESCE(l.project_receive, 0) AS lm_project_receive,
    (COALESCE(s.spv_receive, 0) + COALESCE(c.project_receive, 0))
      - (COALESCE(ls.spv_receive, 0) + COALESCE(l.project_receive, 0)) AS project_receive_change,
    /* 长条穿透 */
    COALESCE(i.ipo_num, 0) AS ipo_num,
    COALESCE(i.ipo_cost, 0) AS ipo_cost,
    COALESCE(i.ipo_valuation, 0) AS ipo_valuation,
    COALESCE(i.fd_num, 0) AS fd_num,
    COALESCE(i.fd_cost, 0) AS fd_cost,
    COALESCE(i.fd_valuation, 0) AS fd_valuation,
    COALESCE(i.sl_num, 0) AS sl_num,
    COALESCE(i.sl_cost, 0) AS sl_cost,
    COALESCE(i.sl_valuation, 0) AS sl_valuation,
    COALESCE(i.o_num, 0) AS o_num,
    COALESCE(i.o_cost, 0) AS o_cost,
    COALESCE(i.o_valuation, 0) AS o_valuation,
    COALESCE(i.ipo_value_h, 0) AS ipo_value_h,
    COALESCE(i.ipo_cost_h, 0) AS ipo_cost_h,
    COALESCE(i.ipo_num_h, 0) AS ipo_num_h,
    COALESCE(i.ipo_value_h, 0) / NULLIF(COALESCE(i.ipo_cost_h, 0), 0) AS ipo_moc_h,
    /* 长条全口径 _a：与弹窗合计一致（b_ipo_p.total_*） */
    COALESCE(i.ipo_cost_a, 0) AS ipo_cost_a,
    COALESCE(i.ipo_valuation_a, 0) AS ipo_valuation_a,
    COALESCE(i.ipo_valuation, 0) / NULLIF(COALESCE(i.ipo_cost, 0), 0) AS ipo_moc,
    COALESCE(i.ipo_valuation_a, 0) / NULLIF(COALESCE(i.ipo_cost_a, 0), 0) AS ipo_moc_a,
    COALESCE(i.fd_cost_a, 0) AS fd_cost_a,
    COALESCE(i.fd_valuation_a, 0) AS fd_valuation_a,
    COALESCE(i.fd_valuation, 0) / NULLIF(COALESCE(i.fd_cost, 0), 0) AS fd_moc,
    COALESCE(i.fd_valuation_a, 0) / NULLIF(COALESCE(i.fd_cost_a, 0), 0) AS fd_moc_a,
    COALESCE(i.sl_cost_a, 0) AS sl_cost_a,
    COALESCE(i.sl_valuation_a, 0) AS sl_valuation_a,
    COALESCE(i.sl_valuation, 0) / NULLIF(COALESCE(i.sl_cost, 0), 0) AS sl_moc,
    COALESCE(i.sl_valuation_a, 0) / NULLIF(COALESCE(i.sl_cost_a, 0), 0) AS sl_moc_a,
    COALESCE(i.o_cost_a, 0) AS o_cost_a,
    COALESCE(i.o_valuation_a, 0) AS o_valuation_a,
    COALESCE(i.o_valuation, 0) / NULLIF(COALESCE(i.o_cost, 0), 0) AS o_moc,
    COALESCE(i.o_valuation_a, 0) / NULLIF(COALESCE(i.o_cost_a, 0), 0) AS o_moc_a,
    COALESCE(i.ipo_cost_h_a, 0) AS ipo_cost_h_a,
    COALESCE(i.ipo_value_h_a, 0) AS ipo_value_h_a,
    COALESCE(i.ipo_value_h_a, 0) / NULLIF(COALESCE(i.ipo_cost_h_a, 0), 0) AS ipo_moc_h_a,
    /* 口径汇总 */
    COALESCE(c.unrealized_h, 0) + COALESCE(s.lp_unrealized, 0) + COALESCE(s.spv_receive, 0) + COALESCE(c.project_receive, 0) AS q_total_value,
    (COALESCE(c.unrealized_h, 0) + COALESCE(s.lp_unrealized, 0) + COALESCE(s.spv_receive, 0) + COALESCE(c.project_receive, 0))
      - (COALESCE(l.unrealized_h, 0) + COALESCE(ls.lp_unrealized, 0) + COALESCE(ls.spv_receive, 0) + COALESCE(l.project_receive, 0)) AS q_total_value_change,
    COALESCE(c.unrealized_h, 0) + COALESCE(c.project_receive, 0) AS c_total_value,
    (COALESCE(c.unrealized_h, 0) + COALESCE(c.project_receive, 0))
      - (COALESCE(l.unrealized_h, 0) + COALESCE(l.project_receive, 0)) AS c_total_value_change,
    (COALESCE(c.unrealized_h, 0) + COALESCE(s.lp_unrealized, 0) + COALESCE(s.spv_receive, 0) + COALESCE(c.project_receive, 0))
        / NULLIF(COALESCE(c.project_paidin, 0) + COALESCE(s.lp_paid, 0), 0) AS q_moc,
    (COALESCE(s.spv_receive, 0) + COALESCE(c.project_receive, 0))
        / NULLIF(COALESCE(c.project_paidin, 0) + COALESCE(s.lp_paid, 0), 0) AS q_dpi,
    (COALESCE(c.unrealized_h, 0) + COALESCE(c.project_receive, 0))
        / NULLIF(COALESCE(c.project_paidin, 0), 0) AS c_moc,
    COALESCE(c.project_receive, 0) / NULLIF(COALESCE(c.project_paidin, 0), 0) AS c_dpi
FROM cur_inv c
LEFT JOIN lm_inv l ON 1 = 1
LEFT JOIN cur_spv s ON 1 = 1
LEFT JOIN lm_spv ls ON 1 = 1
LEFT JOIN cur_ipo i ON 1 = 1
;
