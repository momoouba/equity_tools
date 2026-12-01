-- generate → b_manage_indicator（管理人指标）
WITH
/* marker: spv_num_f_internal_unregistered — 增加内部非备案SPV数量 spv_num_f */
input_params AS (
    SELECT
        '${date}' AS target_date
),
current_version AS (
    SELECT
        version AS current_version
    FROM b_version
    WHERE YEAR(b_date) = YEAR((SELECT target_date FROM input_params))
      AND MONTH(b_date) = MONTH((SELECT target_date FROM input_params))
      AND F_DeleteMark = 0
    ORDER BY CAST(REGEXP_SUBSTR(version, '[0-9]+$') AS UNSIGNED) DESC
    LIMIT 1
),
current_date_stats AS (
    SELECT
        COUNT(CASE WHEN fund_type = '母基金' THEN 1 END) + 1 AS 母基金数量,
        COUNT(CASE WHEN fund_type = '直投基金' THEN 1 END) AS 直投基金数量,
        COUNT(CASE WHEN fund_type = '内部备案SPV' THEN 1 END) AS SPV数量,
        COUNT(CASE WHEN fund_type = '内部非备案SPV' THEN 1 END) AS 非备案SPV数量,
        SUM(CASE WHEN fund_type NOT LIKE '%SPV' THEN sub_amount ELSE 0 END) AS 认缴管理规模,
        SUM(CASE WHEN fund_type NOT LIKE '%SPV' THEN paid_in_amount ELSE 0 END) AS 实缴管理规模,
        SUM(CASE WHEN fund_type NOT LIKE '%SPV' THEN dis_amount ELSE 0 END) AS 累计分配总额,
        (SELECT current_version FROM current_version) AS version,
        (SELECT target_date FROM input_params) AS b_date
    FROM b_manage
    WHERE version = (SELECT current_version FROM current_version)
      AND F_DeleteMark = 0
),
last_year_max_version AS (
    SELECT
        version AS max_version
    FROM b_manage
    WHERE DATE(b_date) = DATE_FORMAT(
            DATE_SUB(MAKEDATE(YEAR((SELECT target_date FROM input_params)), 1), INTERVAL 1 DAY),
            '%Y-%m-%d'
          )
      AND F_DeleteMark = 0
    ORDER BY CAST(REGEXP_SUBSTR(version, '[0-9]+$') AS UNSIGNED) DESC
    LIMIT 1
),
last_year_end_stats AS (
    SELECT
        (SELECT current_version FROM current_version) AS version1,
        (SELECT max_version FROM last_year_max_version) AS version,
        SUM(sub_amount) AS 上年度认缴管理规模,
        SUM(paid_in_amount) AS 上年度实缴管理规模,
        SUM(dis_amount) AS 上年度累计分配总额
    FROM b_manage
    WHERE version = (SELECT max_version FROM last_year_max_version)
      AND F_DeleteMark = 0
      AND fund_type NOT LIKE '%SPV%'
)
SELECT
    cds.version AS version,
    cds.b_date AS b_date,
    cds.母基金数量 AS fof_num,
    cds.直投基金数量 AS direct_num,
    cds.SPV数量 AS spv_num,
    cds.非备案SPV数量 AS spv_num_f,
    cds.认缴管理规模 AS sub_amount,
    cds.实缴管理规模 AS paid_in_amount,
    cds.累计分配总额 AS dis_amount,
    cds.认缴管理规模 - COALESCE(lyes.上年度认缴管理规模, 0) AS sub_add,
    cds.实缴管理规模 - COALESCE(lyes.上年度实缴管理规模, 0) AS paid_in_add,
    cds.累计分配总额 - COALESCE(lyes.上年度累计分配总额, 0) AS dis_add
FROM current_date_stats cds
LEFT JOIN last_year_end_stats lyes ON cds.version = lyes.version1
;