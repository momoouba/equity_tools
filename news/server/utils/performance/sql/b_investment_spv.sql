-- generate → b_investment_spv（SPV 直投项目组合）
-- 配置：数据接口配置，分层 generate，目标表 b_investment_spv，数据库 investment_tools（不要选外部库）
-- 口径：
--   lp_unrealized = a1.unrealized(SPV账本未实现) × lp_ratio
--   last_month_version 取自 b_transaction
--   外部 LP：b_transaction.lp 且名称不在 perf_fund
--   ★SPV口径：仅「单项目 + 有直接外部LP（或硬编码）」；多项目母基金平台（如国方创新）LP/未实现置 0，不进 spv_paidin 等汇总
-- marker: spv_single_project_lp_scope_v1
WITH RECURSIVE input_params AS (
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
/* 对齐生产：上月版本从 b_transaction 取，而不是 b_version */
last_month_version AS (
    SELECT version AS last_month_version
    FROM b_transaction
    WHERE YEAR(b_date) = YEAR(DATE_SUB((SELECT target_date FROM input_params), INTERVAL 1 MONTH))
      AND MONTH(b_date) = MONTH(DATE_SUB((SELECT target_date FROM input_params), INTERVAL 1 MONTH))
      AND F_DeleteMark = 0
    ORDER BY CAST(REGEXP_SUBSTR(version, '[0-9]+$') AS UNSIGNED) DESC
    LIMIT 1
),
spv1 AS (
    SELECT
        f.fund AS fund,
        CASE WHEN f.fund_type LIKE '%内部%' THEN '内部' ELSE '外部' END AS internal,
        CASE WHEN f.fund_type LIKE '%非备案%' THEN '非备案' ELSE '备案' END AS beian,
        f.set_up_date AS set_up_date,
        f.fund_type AS fund_type
    FROM perf_fund f
    WHERE f.version = (SELECT current_version FROM current_version)
      AND f.F_DeleteMark = 0
      AND (
          f.fund_type LIKE '%SPV%'
          OR f.fund_type IN ('内部备案SPV', '外部备案SPV', '内部非备案SPV', '外部非备案SPV')
      )
      AND f.fund IS NOT NULL AND TRIM(f.fund) <> ''
),
/* 外部 LP：排除 perf_fund 中的内部主体（母基金/直投/SPV）；SPV 互投的 lp 也不算外部 */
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
        SUM(CASE WHEN lp IN (SELECT lp FROM lpout) AND transaction_type = '实缴' THEN transaction_amount ELSE 0 END) AS own_lp_paid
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
/* marker: spv_single_project_lp_scope_v1 */
spv_exit_capital AS (
    SELECT
        spv AS fund,
        SUM(IFNULL(capital, 0)) AS exit_capital
    FROM b_transaction
    WHERE version = (SELECT current_version FROM current_version)
      AND transaction_type = '分配'
      AND fund IS NULL AND company IS NULL AND sub_fund IS NULL
      AND spv IS NOT NULL AND lp IS NOT NULL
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
            WHEN fund IN ('湖州产投', '湖州国方产投') THEN 49000000
            WHEN fund = '国方数科' THEN 383500000.00
            ELSE total_flow
        END AS eff_lp
    FROM (
        SELECT node_spv AS fund, SUM(flow) AS total_flow
        FROM spv_penetrate
        GROUP BY node_spv
    ) t
),
spv_spv_invest AS (
    SELECT
        spv AS fund,
        SUM(CASE WHEN lp IN (SELECT fund FROM spv1) AND transaction_type = '实缴' THEN transaction_amount ELSE 0 END) AS spv_in_paid
    FROM b_transaction
    WHERE version = (SELECT current_version FROM current_version)
      AND transaction_type = '实缴'
      AND fund IS NULL AND company IS NULL AND sub_fund IS NULL
      AND spv IS NOT NULL
      AND F_DeleteMark = 0
    GROUP BY spv
),
spv_ratio_final AS (
    SELECT
        t.fund,
        COALESCE(dl.own_lp_paid, 0) AS own_lp_paid,
        COALESCE(el.eff_lp, 0) AS eff_lp,
        COALESCE(si.spv_in_paid, 0) AS spv_in_paid,
        CASE
            WHEN COALESCE(st.total_receive_paid, 0) = 0 THEN 0
            ELSE LEAST(1.0, COALESCE(el.eff_lp, 0) / COALESCE(st.total_receive_paid, 0))
        END AS lp_ratio
    FROM (SELECT DISTINCT fund FROM spv1) t
    LEFT JOIN spv_direct_lp dl ON dl.fund = t.fund
    LEFT JOIN spv_eff_lp el ON el.fund = t.fund
    LEFT JOIN spv_spv_invest si ON si.fund = t.fund
    LEFT JOIN spv_total_in st ON st.fund = t.fund
),
a0 AS (
    SELECT DISTINCT
        spv AS fund,
        version,
        b_date,
        'SPV项目' AS transaction_type,
        company AS project
    FROM b_transaction
    WHERE spv IS NOT NULL
      AND company IS NOT NULL
      AND fund IS NULL
      AND version = (SELECT current_version FROM current_version)
      AND F_DeleteMark = 0
),
a1 AS (
    SELECT
        a0.fund,
        a0.project,
        a0.transaction_type,
        MIN(CASE WHEN b.transaction_type IN ('实缴', '出资') THEN b.transaction_date END) AS transaction_date,
        SUM(CASE WHEN b.transaction_type = '认缴' THEN transaction_amount ELSE 0 END) AS acc_sub,
        SUM(CASE WHEN b.transaction_type = '出资' THEN transaction_amount ELSE 0 END)
          - SUM(CASE WHEN b.transaction_type = '债转股回收' THEN transaction_amount ELSE 0 END) AS acc_paidin,
        SUM(CASE WHEN b.transaction_type IN ('退出', '分红') THEN transaction_amount ELSE 0 END) AS acc_exit,
        SUM(CASE WHEN b.transaction_type IN ('退出', '分红') THEN transaction_amount ELSE 0 END) AS acc_receive,
        SUM(CASE WHEN b.transaction_type = '退出' THEN capital ELSE 0 END) AS acc_exit_capital,
        SUM(CASE WHEN b.transaction_type = '未实现价值' THEN transaction_amount ELSE 0 END) AS unrealized
    FROM a0
    JOIN b_transaction b ON a0.fund = b.spv AND a0.project = b.company
    WHERE b.transaction_type IS NOT NULL
      AND b.version = (SELECT current_version FROM current_version)
      AND b.spv IS NOT NULL AND b.company IS NOT NULL
      AND b.sub_fund IS NULL AND b.fund IS NULL AND b.F_DeleteMark = 0
      AND b.spv IN (SELECT fund FROM spv1 WHERE internal = '内部')
      AND b.transaction_date <= (SELECT target_date FROM input_params)
    GROUP BY a0.fund, a0.project, a0.transaction_type

    UNION ALL

    SELECT
        a0.fund,
        a0.project,
        'SPV项目' AS transaction_type,
        MIN(CASE WHEN b.transaction_type IN ('实缴', '出资') THEN b.transaction_date END) AS transaction_date,
        SUM(CASE WHEN b.transaction_type = '认缴' THEN transaction_amount ELSE 0 END) AS acc_sub,
        SUM(CASE WHEN b.transaction_type = '实缴' THEN transaction_amount ELSE 0 END) AS acc_paidin,
        SUM(CASE WHEN b.transaction_type IN ('分配', '转让') THEN transaction_amount ELSE 0 END) AS acc_exit,
        SUM(CASE WHEN b.transaction_type IN ('分配', '转让') THEN transaction_amount ELSE 0 END) AS acc_receive,
        SUM(CASE WHEN b.transaction_type IN ('分配', '转让') THEN capital ELSE 0 END) AS acc_exit_capital,
        SUM(CASE WHEN b.transaction_type = '未实现价值' AND a0.project = b.company AND a0.fund = b.spv THEN transaction_amount ELSE 0 END) AS unrealized
    FROM a0
    LEFT JOIN b_transaction b ON b.spv = a0.fund
    WHERE b.transaction_type IS NOT NULL
      AND b.version = (SELECT current_version FROM current_version)
      AND b.spv IS NOT NULL AND b.company IS NULL
      AND b.sub_fund IS NULL
      AND b.lp IN (SELECT fund FROM spv1)
      AND b.F_DeleteMark = 0 AND b.fund IS NULL
      AND b.spv IN (SELECT fund FROM spv1 WHERE internal = '外部')
      AND b.transaction_date <= (SELECT target_date FROM input_params)
    GROUP BY 1, 2, 3
),
a2 AS (
    SELECT
        a0.fund,
        a0.project,
        a0.transaction_type,
        MIN(CASE WHEN b.transaction_type IN ('实缴', '出资') THEN b.transaction_date END) AS transaction_date,
        SUM(CASE WHEN b.transaction_type = '认缴' THEN transaction_amount ELSE 0 END) AS acc_sub,
        SUM(CASE WHEN b.transaction_type = '出资' THEN transaction_amount ELSE 0 END)
          - SUM(CASE WHEN b.transaction_type = '债转股回收' THEN transaction_amount ELSE 0 END) AS acc_paidin,
        SUM(CASE WHEN b.transaction_type IN ('退出', '分红') THEN transaction_amount ELSE 0 END) AS acc_exit,
        SUM(CASE WHEN b.transaction_type IN ('退出', '分红') THEN transaction_amount ELSE 0 END) AS acc_receive,
        SUM(CASE WHEN b.transaction_type = '退出' THEN capital ELSE 0 END) AS acc_exit_capital,
        SUM(CASE WHEN b.transaction_type = '未实现价值' THEN transaction_amount ELSE 0 END) AS unrealized
    FROM b_transaction b
    JOIN a0 ON a0.fund = b.spv AND a0.project = b.company
    JOIN spv1 ON spv1.fund = b.spv
    WHERE b.transaction_type IS NOT NULL
      AND b.version = (SELECT last_month_version FROM last_month_version)
      AND b.spv IS NOT NULL AND b.company IS NOT NULL
      AND b.sub_fund IS NULL AND b.fund IS NULL AND b.F_DeleteMark = 0
      AND b.spv IN (SELECT fund FROM spv1 WHERE internal = '内部')
      AND b.transaction_date <= (SELECT target_date FROM input_params)
    GROUP BY a0.fund, a0.project, a0.transaction_type

    UNION ALL

    SELECT
        a0.fund,
        a0.project,
        'SPV项目' AS transaction_type,
        MIN(CASE WHEN b.transaction_type IN ('实缴', '出资') THEN b.transaction_date END) AS transaction_date,
        SUM(CASE WHEN b.transaction_type = '认缴' THEN transaction_amount ELSE 0 END) AS acc_sub,
        SUM(CASE WHEN b.transaction_type = '实缴' THEN transaction_amount ELSE 0 END) AS acc_paidin,
        SUM(CASE WHEN b.transaction_type IN ('分配', '转让') THEN transaction_amount ELSE 0 END) AS acc_exit,
        SUM(CASE WHEN b.transaction_type IN ('分配', '转让') THEN transaction_amount ELSE 0 END) AS acc_receive,
        SUM(CASE WHEN b.transaction_type IN ('分配', '转让') THEN capital ELSE 0 END) AS acc_exit_capital,
        SUM(CASE WHEN b.transaction_type = '未实现价值' AND a0.project = b.company AND a0.fund = b.spv THEN transaction_amount ELSE 0 END) AS unrealized
    FROM b_transaction b
    LEFT JOIN a0 ON b.spv = a0.fund
    WHERE b.transaction_type IS NOT NULL
      AND b.version = (SELECT last_month_version FROM last_month_version)
      AND b.spv IS NOT NULL AND b.company IS NULL
      AND b.sub_fund IS NULL
      AND b.lp IN (SELECT fund FROM spv1)
      AND b.F_DeleteMark = 0 AND b.fund IS NULL
      AND b.spv IN (SELECT fund FROM spv1 WHERE internal = '外部')
      AND b.transaction_date <= (SELECT target_date FROM input_params)
    GROUP BY 1, 2, 3
),
a3 AS (
    SELECT
        a0.fund,
        CASE
            WHEN spv1.beian = '备案' AND spv1.internal = '内部' THEN '内部备案SPV'
            WHEN spv1.beian = '备案' AND spv1.internal = '外部' THEN '外部备案SPV'
            WHEN spv1.beian = '非备案' AND spv1.internal = '内部' THEN '内部非备案SPV'
            WHEN spv1.beian = '非备案' AND spv1.internal = '外部' THEN '外部非备案SPV'
            ELSE spv1.fund_type
        END AS fund_type,
        spv1.set_up_date AS set_up_date
    FROM a0
    LEFT JOIN spv1 ON spv1.fund = a0.fund
),
a4 AS (
    SELECT
        spv AS fund,
        SUM(CASE WHEN lp IN (SELECT DISTINCT fund FROM spv1) AND transaction_type = '实缴' THEN transaction_amount ELSE 0 END) AS fund_paid,
        SUM(CASE WHEN lp IN (SELECT lp FROM lpout) AND transaction_type = '实缴' THEN transaction_amount ELSE 0 END) AS lp_paid,
        SUM(CASE WHEN lp IN (SELECT lp FROM lpout) AND transaction_type = '分配' THEN transaction_amount ELSE 0 END) AS lp_receive
    FROM b_transaction
    WHERE transaction_type IN ('实缴', '分配')
      AND version = (SELECT current_version FROM current_version)
      AND transaction_date <= (SELECT target_date FROM input_params)
      AND fund IS NULL AND spv IS NOT NULL
      AND company IS NULL AND sub_fund IS NULL AND lp IS NOT NULL
      AND F_DeleteMark = 0
    GROUP BY spv
),
a5 AS (
    SELECT
        spv AS fund,
        SUM(CASE WHEN lp IN (SELECT DISTINCT fund FROM spv1) AND transaction_type = '实缴' THEN transaction_amount ELSE 0 END) AS fund_paid,
        SUM(CASE WHEN lp IN (SELECT lp FROM lpout) AND transaction_type = '实缴' THEN transaction_amount ELSE 0 END) AS lp_paid,
        SUM(CASE WHEN lp IN (SELECT lp FROM lpout) AND transaction_type = '分配' THEN transaction_amount ELSE 0 END) AS lp_receive
    FROM b_transaction
    WHERE transaction_type IN ('实缴', '分配')
      AND version = (SELECT last_month_version FROM last_month_version)
      AND transaction_date <= (SELECT target_date FROM input_params)
      AND fund IS NULL AND spv IS NOT NULL
      AND company IS NULL AND sub_fund IS NULL AND lp IS NOT NULL
      AND F_DeleteMark = 0
    GROUP BY spv
),
a6 AS (
    SELECT
        spv AS spv,
        company AS company,
        SUM(CASE WHEN version = (SELECT current_version FROM current_version) AND transaction_type = '未实现价值' THEN transaction_amount ELSE 0 END) AS unrealized,
        SUM(CASE WHEN version = (SELECT last_month_version FROM last_month_version) AND transaction_type = '未实现价值' THEN transaction_amount ELSE 0 END) AS unrealized1
    FROM b_transaction
    WHERE fund IS NOT NULL AND spv IS NOT NULL AND company IS NOT NULL
      AND fund <> '国方一期产品'
      AND transaction_date <= (SELECT target_date FROM input_params)
      AND F_DeleteMark = 0
    GROUP BY 1, 2
),
/* 多项目 = 母基金 SPV 平台（如国方创新），不进 SPV 外部LP口径 */
spv_project_cnt AS (
    SELECT fund, COUNT(DISTINCT project) AS project_cnt
    FROM a0
    WHERE project IS NOT NULL AND TRIM(project) <> ''
    GROUP BY fund
)
SELECT DISTINCT
    a0.b_date AS b_date,
    a0.version AS version,
    a0.fund AS fund,
    a3.fund_type AS fund_type,
    a3.set_up_date AS set_up_date,
    a0.project AS project,
    a1.transaction_date AS first_date,
    a0.transaction_type AS transaction_type,
    a1.acc_sub AS acc_sub,
    a1.acc_paidin AS acc_paidin,
    CASE WHEN (a1.acc_paidin - a1.acc_exit_capital) < 1000 THEN 0 ELSE a1.acc_paidin - a1.acc_exit_capital END AS rest_cost,
    a1.acc_exit AS acc_exit,
    a1.acc_receive AS acc_receive,
    COALESCE(a6.unrealized, 0) AS unrealized,
    COALESCE(a1.acc_sub, 0) - COALESCE(a2.acc_sub, 0) AS change_sub,
    COALESCE(a1.acc_paidin, 0) - COALESCE(a2.acc_paidin, 0) AS change_paidin,
    COALESCE(a1.acc_exit, 0) - COALESCE(a2.acc_exit, 0) AS change_exit,
    COALESCE(a1.acc_receive, 0) - COALESCE(a2.acc_receive, 0) AS change_receive,
    COALESCE(a4.fund_paid, 0) AS fund_paid,
    /*
      SPV口径 LP 金额：
      1) 多项目平台 → 0（归母基金，不进 spv_paidin / 全口径 LP）
      2) 单项目且有直接外部LP（或硬编码特例）→ eff_lp
      3) 仅穿透残差、无直接外部LP → 0
    */
    CASE
        WHEN COALESCE(pc.project_cnt, 0) > 1 THEN 0
        WHEN a0.fund IN ('国方数科', '湖州产投', '湖州国方产投') THEN COALESCE(sr.eff_lp, 0)
        WHEN COALESCE(sr.own_lp_paid, 0) > 0 THEN COALESCE(sr.eff_lp, 0)
        ELSE 0
    END AS lp_paid,
    CASE
        WHEN COALESCE(pc.project_cnt, 0) > 1 THEN 0
        WHEN a0.fund IN ('国方数科', '湖州产投', '湖州国方产投') OR COALESCE(sr.own_lp_paid, 0) > 0
            THEN COALESCE(sr.eff_lp, 0) - COALESCE(sr.lp_ratio, 0) * COALESCE(ec.exit_capital, 0)
        ELSE 0
    END AS lp_rest_cost,
    CASE
        WHEN COALESCE(pc.project_cnt, 0) > 1 THEN 0
        WHEN a0.fund IN ('国方数科', '湖州产投', '湖州国方产投') OR COALESCE(sr.own_lp_paid, 0) > 0
            THEN COALESCE(a4.lp_receive, 0)
        ELSE 0
    END AS lp_receive,
    CASE
        WHEN COALESCE(pc.project_cnt, 0) > 1 THEN 0
        WHEN a0.fund IN ('国方数科', '湖州产投', '湖州国方产投') OR COALESCE(sr.own_lp_paid, 0) > 0
            THEN COALESCE(a4.lp_receive, 0) - COALESCE(a5.lp_receive, 0)
        ELSE 0
    END AS lp_receive_change,
    CASE
        WHEN COALESCE(pc.project_cnt, 0) > 1 THEN 0
        WHEN COALESCE(sr.lp_ratio, 0) = 0 THEN 0
        WHEN a0.fund IN ('国方数科', '湖州产投', '湖州国方产投') OR COALESCE(sr.own_lp_paid, 0) > 0
            THEN COALESCE(a1.unrealized, 0) * sr.lp_ratio
        ELSE 0
    END AS lp_unrealized,
    CASE
        WHEN COALESCE(pc.project_cnt, 0) > 1 THEN 0
        WHEN COALESCE(sr.lp_ratio, 0) = 0 THEN 0
        WHEN a0.fund IN ('国方数科', '湖州产投', '湖州国方产投') OR COALESCE(sr.own_lp_paid, 0) > 0
            THEN (COALESCE(a1.unrealized, 0) - COALESCE(a2.unrealized, 0)) * sr.lp_ratio
        ELSE 0
    END AS lp_unrealized_change
FROM a0
LEFT JOIN a1 ON a1.fund = a0.fund AND a1.project = a0.project
LEFT JOIN a2 ON a2.fund = a0.fund AND a2.project = a0.project
LEFT JOIN a3 ON a3.fund = a0.fund
LEFT JOIN a4 ON a4.fund = a0.fund
LEFT JOIN a5 ON a5.fund = a0.fund
LEFT JOIN a6 ON a0.fund = a6.spv AND a0.project = a6.company
LEFT JOIN spv_exit_capital ec ON ec.fund = a0.fund
LEFT JOIN spv_ratio_final sr ON sr.fund = a0.fund
LEFT JOIN spv_project_cnt pc ON pc.fund = a0.fund
WHERE NOT ((SELECT target_date FROM input_params) < '2026-09-01' AND a0.project = '可灵智能')
ORDER BY a3.fund_type, a3.set_up_date, a1.transaction_date
;
