-- wash → b_transaction（交易明细洗数，外库执行）
-- 含：直投基金经 SPV 通道投项目预处理（实缴→出资/认缴、分配→退出、分红拆分）
-- 对齐生产 1_b_transaction：a3_new/a6_new 择优（调整优先）、a11 含 SPV 未实现价值
-- marker: txn_align_prod_a3a6_spv_unreal_v1
-- 占位：target_date / first_date / version 由版本创建执行器替换
WITH input_params AS (
    SELECT 
        '${date}' AS target_date,
			STR_TO_DATE(CONCAT(DATE_FORMAT('${date}', '%Y-%m'), '-01'), '%Y-%m-%d') AS first_date
),
-- 获取目标月份的最新版本号
		current_version AS (
SELECT 
    version AS current_version
FROM b_version
WHERE YEAR(b_date) = YEAR((SELECT target_date FROM input_params))
  AND MONTH(b_date) = MONTH((SELECT target_date FROM input_params)) 
  AND F_DeleteMark = 0
ORDER BY 
    CAST(REGEXP_SUBSTR(version, '[0-9]+$') AS UNSIGNED) DESC
LIMIT 1),
-- 上月未实现：取源库 b_transaction 上月最大 version；第一个月无行则按 0
last_month_version AS (
    SELECT
        version AS last_month_version
    FROM b_transaction
    WHERE YEAR(b_date) = YEAR(DATE_SUB((SELECT target_date FROM input_params), INTERVAL 1 MONTH))
      AND MONTH(b_date) = MONTH(DATE_SUB((SELECT target_date FROM input_params), INTERVAL 1 MONTH))
      AND F_DeleteMark = 0
    ORDER BY
        CAST(REGEXP_SUBSTR(version, '[0-9]+$') AS UNSIGNED) DESC
    LIMIT 1
),
-- 定义公共表表达式 a1
-- 在时间范围内定义母基金或直投基金范围
a1 AS (
    -- 从 fof_fund_management 表中选择 f_id 和 f_name，条件是 F_DeleteMark 为 0
SELECT DISTINCT fr.fof_in as f_id,
case when fof.f_name ='长三角协同引领基金' then '长三角二期' else fof.f_name end as fund 
 FROM fundraising fr
LEFT JOIN fof_fund_management fof ON fr.fof_in =fof.f_id and fof.F_DeleteMark = 0
where 
fr.sign_date is not null
and date(fr.sign_date) <= (SELECT target_date FROM input_params)
and fr.F_DeleteMark = 0 
and fr.fof_in is not null and fr.fof_in <>''
    -- 合并结果集
    UNION ALL
    -- 从 direct_fund_management 表中选择 f_id 和 f_name，条件是 F_DeleteMark 为 0
SELECT DISTINCT fr.direct_in as f_id,d.f_name as fund FROM fundraising fr
LEFT JOIN direct_fund_management d ON fr.direct_in =d.f_id and d.F_DeleteMark = 0
where 
fr.sign_date is not null
and date(fr.sign_date) <= (SELECT target_date FROM input_params)
and fr.F_DeleteMark = 0 
and fr.direct_in is not null and fr.direct_in <>''
),
-- ipo.f_id = 项目流水 ipomanageid；首次项目交易日 = 该 IPO 关联流水最早交易日
ipo_fof_first_txn AS (
    SELECT
        ipo.fof_id,
        ipo.company AS company_id,
        MIN(ptd.transaction_date) AS first_txn_date
    FROM ipo
    INNER JOIN project_transaction_detail ptd
        ON ptd.ipomanageid = ipo.f_id
       AND ptd.F_DeleteMark = 0
       AND ptd.transaction_date IS NOT NULL
    WHERE ipo.F_DeleteMark = 0
      AND ipo.fof_id IS NOT NULL AND ipo.fof_id <> ''
      AND ipo.company IS NOT NULL AND ipo.company <> ''
    GROUP BY ipo.fof_id, ipo.company
),
ipo_direct_first_txn AS (
    SELECT
        ipo.fund AS direct_id,
        ipo.company AS company_id,
        MIN(ptd.transaction_date) AS first_txn_date
    FROM ipo
    INNER JOIN project_transaction_detail ptd
        ON ptd.ipomanageid = ipo.f_id
       AND ptd.F_DeleteMark = 0
       AND ptd.transaction_date IS NOT NULL
    WHERE ipo.F_DeleteMark = 0
      AND ipo.fund IS NOT NULL AND ipo.fund <> ''
      AND ipo.company IS NOT NULL AND ipo.company <> ''
    GROUP BY ipo.fund, ipo.company
),
ipo_spv_first_txn AS (
    SELECT
        ipo.spv AS spv_id,
        ipo.company AS company_id,
        MIN(ptd.transaction_date) AS first_txn_date
    FROM ipo
    INNER JOIN project_transaction_detail ptd
        ON ptd.ipomanageid = ipo.f_id
       AND ptd.F_DeleteMark = 0
       AND ptd.transaction_date IS NOT NULL
    WHERE ipo.F_DeleteMark = 0
      AND ipo.spv IS NOT NULL AND ipo.spv <> ''
      AND ipo.company IS NOT NULL AND ipo.company <> ''
    GROUP BY ipo.spv, ipo.company
),
ipo_sf_first_txn AS (
    SELECT
        ipo.sonfund AS sub_fund_id,
        ipo.company AS company_id,
        MIN(ptd.transaction_date) AS first_txn_date
    FROM ipo
    INNER JOIN project_transaction_detail ptd
        ON ptd.ipomanageid = ipo.f_id
       AND ptd.F_DeleteMark = 0
       AND ptd.transaction_date IS NOT NULL
    WHERE ipo.F_DeleteMark = 0
      AND ipo.sonfund IS NOT NULL AND ipo.spv is null
      AND ipo.company IS NOT NULL AND ipo.company <> ''
    GROUP BY ipo.sonfund, ipo.company
),
-- 取上月的未实现价值
cv0 as (

-- 查母基金直投项目的未实现价值
SELECT 
a1.f_id as f_id, 
a1.fund as fund,
SUM( COALESCE(transaction_amount,0)) as unrealized
FROM 
 b_transaction b
 LEFT JOIN a1 on a1.fund =b.fund 
 where b.version = (SELECT last_month_version FROM last_month_version) 
 and b.lp is null and b.F_DeleteMark = 0  
 and b.sub_fund is NULL and b.spv is not null and b.transaction_type = '未实现价值' and a1.fund is not null
 GROUP BY 1,2
 union all
-- 查直投项目的未实现价值
 SELECT 
a1.f_id as f_id, 
a1.fund as fund,
SUM(COALESCE(transaction_amount,0)) as unrealized
FROM 
 b_transaction b
 LEFT JOIN a1 on a1.fund =b.fund 
 where b.version = (SELECT last_month_version FROM last_month_version) 
 and b.lp is null and b.F_DeleteMark = 0  
 and b.company is not NULL and b.spv is null and sub_fund is null and b.transaction_type = '未实现价值' and a1.fund is not null
 GROUP BY 1,2
  ),
	-- 直投/母基的上月未实现价值
cv as (
SELECT 
f_id,
fund, 
sum(COALESCE(unrealized,0)) as unrealized 
from cv0
GROUP BY 1,2),
-- 定义公共表表达式 a2
a2 AS (
    -- 从 fund_transaction_detail 表中选择相关信息-母基金投资-实缴
    SELECT 
        a1.f_id,
				null as lp,
        a1.fund AS fund,
        spv.f_name AS SPV,
        sf.f_name AS Sub_fund,
        ic.f_name AS company,
        ftd.received_date AS transactiondate,
        '实缴' AS transactiontype,
        ftd.amount AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        null as scene_tag
    FROM 
        fund_transaction_detail ftd
        -- 左连接 a1 表，连接条件是 a1.f_id 等于 ftd.fof_out 且 ftd.F_DeleteMark 为 0
        LEFT JOIN a1 ON a1.f_id = ftd.fof_out AND ftd.F_DeleteMark = 0
        -- 左连接 sub_fund_management 表，连接条件是 sf.f_id 等于 ftd.sub_fund_in 且 sf.F_DeleteMark 为 0
        LEFT JOIN sub_fund_management sf ON sf.f_id = ftd.sub_fund_in AND sf.F_DeleteMark = 0 
        -- 左连接 spv_management 表，连接条件是 spv.f_id 等于 ftd.spv_in 且 spv.F_DeleteMark 为 0
        LEFT JOIN spv_management spv ON spv.f_id = ftd.spv_in AND spv.F_DeleteMark = 0
				LEFT JOIN pre_investment pi on pi.f_id = ftd.project_id
				LEFT JOIN invested_company ic on ic.f_id = pi.company_id
    WHERE 
        ftd.fof_out IS NOT NULL and ftd.fof_out <>'' 
				AND ftd.F_DeleteMark = 0 
				and ftd.transaction_type ='3bbb016827a54e0eb274dfa385276e53'
				and((ftd.spv_in is not null AND FTD.SPV_IN <>'') or (ftd.sub_fund_in is not null AND ftd.sub_fund_in <>''))
				and ftd.received_date is not null  
				and date(ftd.received_date) <= (SELECT target_date FROM input_params)
				union ALL
				-- 从 fund_transaction_detail 表中选择相关信息-母基金投资-分配-spv
				 SELECT 
        a1.f_id,
				null as lp,
        a1.fund AS fund,
        spv.f_name AS SPV,
        null AS Sub_fund,
        ic.f_name AS company,
        date(ftd.received_date) AS transactiondate,
        '分配' AS transactiontype,
 COALESCE(ftd.amount,0)  AS amount,
				 COALESCE(ftd.capital,0)+COALESCE(ftd.uninvested,0) as capital,
				 COALESCE(ftd.earning,0)+COALESCE(ftd.dividend,0)+COALESCE(ftd.penalty,0)+COALESCE(ftd.others,0) as profit,
				COALESCE(ftd.dividend,0) as dividend,
        CASE
            WHEN COALESCE(NULLIF(ftd.company_id, ''), pi_ipo.company_id) IS NULL THEN NULL
            WHEN ipo_ft.first_txn_date IS NOT NULL
             AND DATE(ftd.received_date) >= DATE(ipo_ft.first_txn_date) THEN '上市后'
            ELSE '上市前'
        END AS scene_tag
    FROM 
        fund_transaction_detail ftd
        -- 左连接 a1 表，连接条件是 a1.f_id 等于 ftd.fof_out 且 ftd.F_DeleteMark 为 0
        LEFT JOIN a1 ON a1.f_id = ftd.fof_out AND ftd.F_DeleteMark = 0
        -- 左连接 spv_management 表，连接条件是 spv.f_id 等于 ftd.spv_in 且 spv.F_DeleteMark 为 0
        LEFT JOIN spv_management spv ON spv.f_id = ftd.spv_in AND spv.F_DeleteMark = 0
        -- 左连接 dsai.base_dictionarydata 表，连接条件是 bd.f_id 等于 ftd.transaction_type
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ftd.transaction_type
        LEFT JOIN pre_investment pi_ipo ON pi_ipo.f_id = ftd.project_id AND pi_ipo.F_DeleteMark = 0
				LEFT JOIN invested_company ic on ic.f_id = COALESCE(NULLIF(ftd.company_id, ''), pi_ipo.company_id)
        LEFT JOIN ipo_fof_first_txn ipo_ft
            ON ipo_ft.fof_id = ftd.fof_out
           AND ipo_ft.company_id = COALESCE(NULLIF(ftd.company_id, ''), pi_ipo.company_id)
    WHERE 
        ftd.fof_out IS NOT NULL and ftd.fof_out <>''
				AND ftd.F_DeleteMark = 0 
				and ftd.transaction_type= 'c74c96010fee4a1d8dbae0b8b02f94ea'  
				and ftd.spv_in is not null AND ftd.spv_in <>''
				and ftd.received_date is not null 
				and date(ftd.received_date) <= (SELECT target_date FROM input_params)
				union ALL
								-- 从 fund_transaction_detail 表中选择相关信息-母基金投资-分配-子基金
				 SELECT 
        a1.f_id,
				null as lp,
        a1.fund AS fund,
        null AS SPV,
        sf.f_name AS Sub_fund,
        null AS company,
        date(ftd.received_date) AS transactiondate,
        '分配' AS transactiontype,
        ftd.amount AS amount,
				COALESCE(ftd.capital,0)+COALESCE(ftd.uninvested,0) as capital,
				COALESCE(ftd.earning,0)+COALESCE(ftd.dividend,0)+COALESCE(ftd.penalty,0)+COALESCE(ftd.others,0) as profit,
				COALESCE(ftd.dividend,0) as dividend,
        null as scene_tag
    FROM 
        fund_transaction_detail ftd
        -- 左连接 a1 表，连接条件是 a1.f_id 等于 ftd.fof_out 且 ftd.F_DeleteMark 为 0
        LEFT JOIN a1 ON a1.f_id = ftd.fof_out AND ftd.F_DeleteMark = 0
        -- 左连接 sub_fund_management 表，连接条件是 sf.f_id 等于 ftd.sub_fund_in 且 sf.F_DeleteMark 为 0
        LEFT JOIN sub_fund_management sf ON sf.f_id = ftd.sub_fund_in AND sf.F_DeleteMark = 0 
        -- 左连接 dsai.base_dictionarydata 表，连接条件是 bd.f_id 等于 ftd.transaction_type
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ftd.transaction_type
    WHERE 
        ftd.fof_out IS NOT NULL and ftd.fof_out <>''
				AND ftd.F_DeleteMark = 0 
				and ftd.transaction_type= 'c74c96010fee4a1d8dbae0b8b02f94ea'  
				and ftd.sub_fund_in is not null AND ftd.sub_fund_in <>''
				and ftd.received_date is not null 
				and date(ftd.received_date) <= (SELECT target_date FROM input_params)
				union ALL
				-- 从 fund_transaction_detail 表中选择相关信息-母基金投资-转让  特指已实缴转让，其中transfercapital退伙认缴，transferpaidin退伙实缴都大于0，amount大于0，
				SELECT 
        a1.f_id,
				null as lp,
        a1.fund AS fund,
        spv.f_name AS SPV,
        sf.f_name AS Sub_fund,
        ic.f_name AS company,
        date(ftd.received_date) AS transactiondate,
        '转让' AS transactiontype,
        ftd.amount AS amount,
				CASE
					WHEN ftd.sub_fund_in IS NOT NULL AND ftd.sub_fund_in <> ''
					THEN COALESCE(NULLIF(ftd.transfercapital, 0), ftd.capital, 0)
					ELSE COALESCE(ftd.capital, 0)
				END as capital,
				COALESCE(ftd.earning,0) as profit,
				0 as dividend,
        CASE
            WHEN ftd.sub_fund_in IS NOT NULL AND ftd.sub_fund_in <> '' THEN NULL
            ELSE 'SPV份额转让'
        END AS scene_tag
    FROM 
        fund_transaction_detail ftd
        -- 左连接 a1 表，连接条件是 a1.f_id 等于 ftd.fof_out 且 ftd.F_DeleteMark 为 0
        LEFT JOIN a1 ON a1.f_id = ftd.fof_out AND ftd.F_DeleteMark = 0
        -- 左连接 sub_fund_management 表，连接条件是 sf.f_id 等于 ftd.sub_fund_in 且 sf.F_DeleteMark 为 0
        LEFT JOIN sub_fund_management sf ON sf.f_id = ftd.sub_fund_in AND sf.F_DeleteMark = 0 
        -- 左连接 spv_management 表，连接条件是 spv.f_id 等于 ftd.spv_in 且 spv.F_DeleteMark 为 0
        LEFT JOIN spv_management spv ON spv.f_id = ftd.spv_in AND spv.F_DeleteMark = 0
				LEFT JOIN invested_company ic on ic.f_id = ftd.company_id
    WHERE 
        ftd.fof_out IS NOT NULL and ftd.fof_out <>''
				AND ftd.F_DeleteMark = 0 
			  and ftd.transaction_type = '44c911b06f5b43129e1bfa681d71c7aa' 
				and ((ftd.spv_in is not null AND ftd.spv_in<>'') or (ftd.sub_fund_in is not null AND ftd.sub_fund_in <>''))
				and ftd.transfercapital >=0 and ftd.transferpaidin >=0 and ftd.amount >0
		    and ftd.received_date is not null 
				and date(ftd.received_date) <= (SELECT target_date FROM input_params) 
				
		union all 
		-- 缩募看转让类型的子基金交易，交易金额是0的退伙认缴金额transfercapital>0,退伙实缴金额transferpaidin=0
		SELECT 
        a1.f_id,
				NULL as lp,
        a1.fund AS fund,
        NULL AS SPV,
        sf.f_name AS Sub_fund,
        null AS company,
        date(ftd.received_date)  AS transactiondate,
        '缩募' AS transactiontype,
        ftd.transfercapital AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM fund_transaction_detail  ftd
		LEFT JOIN a1 ON a1.f_id = ftd.fof_out
    LEFT JOIN sub_fund_management sf on sf.f_id = ftd.sub_fund_in and sf.F_DeleteMark = 0 
		where 
		ftd.fof_out is not null and ftd.fof_out <>''
		and ftd.received_date is not null 
		and date(ftd.received_date) <=(SELECT target_date FROM input_params) 
		and ftd.F_DeleteMark = 0  
		and ftd.sub_fund_in is not NULL  and ftd.sub_fund_in <>'' 
		and ftd.transaction_type ='44c911b06f5b43129e1bfa681d71c7aa' 
		and ftd.amount = 0 and ftd.transferpaidin = 0 and ftd.transfercapital>0
		
		union all 
		-- 空份额转让的实付加认缴 空份额看转让类型的子基金交易，交易金额是大于0的,退伙认缴金额transfercapital>0 ,退伙实缴金额transferpaidin=0, 
		SELECT 
        a1.f_id,
				NULL as lp,
        a1.fund AS fund,
        NULL AS SPV,
        sf.f_name AS Sub_fund,
        null AS company,
        date(ftd.received_date)  AS transactiondate,
        '空份额转让总额' AS transactiontype,
        ftd.transfercapital+ ftd.amount AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM fund_transaction_detail  ftd
		LEFT JOIN a1 ON a1.f_id = ftd.fof_out
    LEFT JOIN sub_fund_management sf on sf.f_id = ftd.sub_fund_in and sf.F_DeleteMark = 0 
		where 
		ftd.received_date is not null 
		and date(ftd.received_date) <=(SELECT target_date FROM input_params) 
		and ftd.F_DeleteMark = 0 
		and ftd.fof_out is not null and ftd.fof_out <>''
		and ftd.sub_fund_in is not NULL and ftd.sub_fund_in <>''  
		and ftd.transaction_type ='44c911b06f5b43129e1bfa681d71c7aa' 
		and ftd.amount > 0	and ftd.transferpaidin = 0 and ftd.transfercapital>0
		union all 
		-- 空份额转让实付部分，空份额看转让类型的子基金交易，交易金额是大于0的,退伙认缴金额transfercapital>0 ,退伙实缴金额transferpaidin=0, 
		SELECT 
        a1.f_id,
				NULL as lp,
        a1.fund AS fund,
        NULL AS SPV,
        sf.f_name AS Sub_fund,
        null AS company,
        date(ftd.received_date)  AS transactiondate,
        '空份额转让实付' AS transactiontype,
        ftd.amount AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM fund_transaction_detail  ftd
		LEFT JOIN a1 ON a1.f_id = ftd.fof_out
    LEFT JOIN sub_fund_management sf on sf.f_id = ftd.sub_fund_in and sf.F_DeleteMark = 0 
		where 
	  ftd.received_date is not null 
		and date(ftd.received_date) <=(SELECT target_date FROM input_params) 
		and ftd.F_DeleteMark = 0 
		and ftd.fof_out is not null and ftd.fof_out <>''
		and ftd.sub_fund_in is not NULL and ftd.sub_fund_in <>''
		and ftd.transaction_type ='44c911b06f5b43129e1bfa681d71c7aa' 
		and ftd.amount > 0	and ftd.transferpaidin = 0 and ftd.transfercapital>0		  
    -- 合并结果集
    UNION ALL 
    -- 从 project_transaction_detail 表中选择相关信息-直投基金投资
    SELECT
        a1.f_id,
				null as lp,
        a1.fund AS fund,
        NULL AS spv,
        NULL AS Sub_fund,
        ic.f_name AS company,
        ptd.transaction_date  AS transactiondate,
        bd.F_FullName AS transactiontype,
        COALESCE(ptd.transaction_amount,0) AS amount,
				COALESCE(ptd.exit_cost,0) as capital,
				COALESCE(ptd.exit_income,0) as profit,
				case when ptd.transaction_type ='6bf972719a1d45a192535599fc670823' then COALESCE(ptd.transaction_amount,0) else 0 end as dividend,
        CASE
            WHEN ptd.transaction_type IN (
                'd199612214994bd9a6f838f98670ed3e',
                '6bf972719a1d45a192535599fc670823'
            ) THEN CASE
                WHEN ipo_dt.first_txn_date IS NOT NULL
                 AND DATE(ptd.transaction_date) >= DATE(ipo_dt.first_txn_date) THEN '上市后'
                ELSE '上市前'
            END
            ELSE NULL
        END AS scene_tag
    FROM 
        project_transaction_detail AS ptd
        -- 左连接 a1 表，连接条件是 a1.f_id 等于 ptd.direct_out
        LEFT JOIN a1 ON a1.f_id = ptd.direct_out 
        -- 左连接 invested_company 表，连接条件是 ic.f_id 等于 ptd.receive_side 且 ic.F_DeleteMark 为 0
        LEFT JOIN invested_company ic ON ic.f_id = ptd.receive_side AND ic.F_DeleteMark = 0 
        -- 左连接 dsai.base_dictionarydata 表，连接条件是 bd.f_id 等于 ptd.transaction_type
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ptd.transaction_type 
        LEFT JOIN ipo_direct_first_txn ipo_dt
            ON ipo_dt.direct_id = ptd.direct_out
           AND ipo_dt.company_id = ptd.receive_side 
    WHERE 
		ptd.transaction_date is not null 
		and date(ptd.transaction_date) <= (SELECT target_date FROM input_params)   
    and ptd.direct_out IS NOT NULL and ptd.direct_out <>''
		AND ptd.F_DeleteMark = 0 
		and ptd.transaction_type in ('4c5ec4175d354e728f28f3fee8ad53e3','6bf972719a1d45a192535599fc670823','d199612214994bd9a6f838f98670ed3e','2dc8bb7c38324215bbf5418afd0b0c81') 
		and ptd.receive_side is not NULL and ptd.receive_side <>''
/* marker: direct_spv_channel_preprocess_v1 */
union all
        -- 从 fund_transaction_detail 表中选择相关信息-直投基金投资-SPV通道
    SELECT
        a1.f_id,
        null as lp,
        a1.fund AS fund,
        NULL AS spv,
        NULL AS Sub_fund,
        ic.f_name AS company,
        ftd.received_date AS transactiondate,
        case when bd.F_FullName = '实缴' then '出资' when bd.F_FullName = '分配' then '退出' ELSE NULL end AS transactiontype,
        COALESCE(ftd.amount,0) AS amount,
        COALESCE(ftd.capital,0) as capital,
        COALESCE(ftd.earning,0) as profit,
        0 as dividend,
        CASE
            WHEN bd.F_FullName = '分配' THEN CASE
                WHEN ipo_dt.first_txn_date IS NOT NULL
                 AND DATE(ftd.received_date) >= DATE(ipo_dt.first_txn_date) THEN '上市后'
                ELSE '上市前'
            END
            ELSE NULL
        END AS scene_tag
    FROM
        fund_transaction_detail AS ftd
        LEFT JOIN a1 ON a1.f_id = ftd.direct_out
        LEFT JOIN invested_company ic ON ic.f_id = ftd.company_id AND ic.F_DeleteMark = 0
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ftd.transaction_type
        LEFT JOIN ipo_direct_first_txn ipo_dt
            ON ipo_dt.direct_id = ftd.direct_out
           AND ipo_dt.company_id = ftd.company_id
    WHERE
        ftd.received_date is not null
        and date(ftd.received_date) <= (SELECT target_date FROM input_params)
        and ftd.direct_out IS NOT NULL and ftd.direct_out <>''
        AND ftd.F_DeleteMark = 0 and ftd.spv_in is not null
        and ftd.company_id is not NULL and ftd.company_id <>''

    union all
        -- 从 fund_transaction_detail 表中选择相关信息-直投基金投资-SPV通道（实缴记认缴）
    SELECT
        a1.f_id,
        null as lp,
        a1.fund AS fund,
        NULL AS spv,
        NULL AS Sub_fund,
        ic.f_name AS company,
        ftd.received_date AS transactiondate,
        case when bd.F_FullName = '实缴' then '认缴' ELSE NULL end AS transactiontype,
        COALESCE(ftd.amount,0) AS amount,
        COALESCE(ftd.capital,0) as capital,
        COALESCE(ftd.earning,0) as profit,
        0 as dividend,
        NULL AS scene_tag
    FROM
        fund_transaction_detail AS ftd
        LEFT JOIN a1 ON a1.f_id = ftd.direct_out
        LEFT JOIN invested_company ic ON ic.f_id = ftd.company_id AND ic.F_DeleteMark = 0
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ftd.transaction_type
    WHERE
        ftd.received_date is not null
        and date(ftd.received_date) <= (SELECT target_date FROM input_params)
        and ftd.direct_out IS NOT NULL and ftd.direct_out <>''
        AND ftd.F_DeleteMark = 0 and ftd.spv_in is not null
        and ftd.transaction_type = '3bbb016827a54e0eb274dfa385276e53'
        and ftd.company_id is not NULL and ftd.company_id <>''

    union all
    -- 直投基金SPV通道的分红拆分
    SELECT
        a1.f_id,
        null as lp,
        a1.fund AS fund,
        NULL AS spv,
        NULL AS Sub_fund,
        ic.f_name AS company,
        ftd.received_date AS transactiondate,
        '分红' AS transactiontype,
        COALESCE(ftd.dividend,0) AS amount,
        0 as capital,
        0 as profit,
        0 as dividend,
        CASE
            WHEN ipo_dt.first_txn_date IS NOT NULL
             AND DATE(ftd.received_date) >= DATE(ipo_dt.first_txn_date) THEN '上市后'
            ELSE '上市前'
        END AS scene_tag
    FROM
        fund_transaction_detail AS ftd
        LEFT JOIN a1 ON a1.f_id = ftd.direct_out
        LEFT JOIN invested_company ic ON ic.f_id = ftd.company_id AND ic.F_DeleteMark = 0
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ftd.transaction_type
        LEFT JOIN ipo_direct_first_txn ipo_dt
            ON ipo_dt.direct_id = ftd.direct_out
           AND ipo_dt.company_id = ftd.company_id
    WHERE
        ftd.received_date is not null
        and date(ftd.received_date) <= (SELECT target_date FROM input_params)
        and ftd.direct_out IS NOT NULL and ftd.direct_out <>''
        AND ftd.F_DeleteMark = 0 and ftd.spv_in is not null
        and ftd.transaction_type = 'c74c96010fee4a1d8dbae0b8b02f94ea'
        and ftd.company_id is not NULL and ftd.company_id <>'' and ftd.dividend > 0

-- 从 fund_transaction_detail 表中选择相关信息 -母基金的LP
 union ALL
    SELECT 
        a1.f_id,
				COALESCE(
            (SELECT lp.f_name FROM lp WHERE lp.f_id = ftd.lp_out AND ftd.fof_in = a1.f_id AND ftd.transaction_type IN ('3bbb016827a54e0eb274dfa385276e53', 'c74c96010fee4a1d8dbae0b8b02f94ea') AND ftd.F_DeleteMark = 0),
            (SELECT gp.f_name FROM gp WHERE gp.f_id = ftd.gp_out AND ftd.fof_in = a1.f_id AND ftd.transaction_type IN ('3bbb016827a54e0eb274dfa385276e53', 'c74c96010fee4a1d8dbae0b8b02f94ea') AND ftd.F_DeleteMark = 0)
        ) AS lp,
        a1.fund AS fund,
        null AS SPV,
        NULL AS Sub_fund,
        NULL AS company,
        ftd.received_date AS transactiondate,
        bd.F_FullName AS transactiontype,
        ftd.amount AS amount,
				COALESCE(ftd.capital,0) +COALESCE(ftd.uninvested,0) as capital,
				COALESCE(ftd.earning,0)+COALESCE(ftd.dividend,0)+COALESCE(ftd.penalty,0)+COALESCE(ftd.others,0) as profit,
				COALESCE(ftd.dividend,0) as dividend,
        NULL as scene_tag
    FROM 
        fund_transaction_detail ftd
        -- 左连接 a1 表，连接条件是 a1.f_id 等于 ftd.fof_out 且 ftd.F_DeleteMark 为 0
        LEFT JOIN a1 ON a1.f_id = ftd.fof_in AND ftd.F_DeleteMark = 0
        -- 左连接 dsai.base_dictionarydata 表，连接条件是 bd.f_id 等于 ftd.transaction_type
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ftd.transaction_type
    WHERE 
        ftd.fof_in IS NOT NULL and ftd.fof_in <>''
				AND ftd.F_DeleteMark = 0 
				and ftd.received_date is not null  and ftd.transaction_type in ('3bbb016827a54e0eb274dfa385276e53','c74c96010fee4a1d8dbae0b8b02f94ea','44c911b06f5b43129e1bfa681d71c7aa')  
				AND ((ftd.lp_out IS NOT NULL and ftd.lp_out <>'') OR (ftd.gp_out IS NOT NULL and ftd.gp_out  <>'' ))
				AND ftd.received_date is not null 
				and date(ftd.received_date) <= (SELECT target_date FROM input_params) 
    -- 合并结果集
		UNION ALL 
    -- 从 fund_transaction_detail表中选择相关信息-直投基金LP
    SELECT
        a1.f_id,
				COALESCE(
            (SELECT lp.f_name FROM lp WHERE lp.f_id = ftd.lp_out AND ftd.direct_in = a1.f_id AND ftd.transaction_type IN ('3bbb016827a54e0eb274dfa385276e53', 'c74c96010fee4a1d8dbae0b8b02f94ea') AND ftd.F_DeleteMark = 0),
            (SELECT gp.f_name FROM gp WHERE gp.f_id = ftd.gp_out AND ftd.direct_in = a1.f_id AND ftd.transaction_type IN ('3bbb016827a54e0eb274dfa385276e53', 'c74c96010fee4a1d8dbae0b8b02f94ea') AND ftd.F_DeleteMark = 0),
						(SELECT fof.f_name FROM fof_fund_management fof WHERE fof.f_id = ftd.fof_out AND ftd.direct_in = a1.f_id AND ftd.transaction_type IN ('3bbb016827a54e0eb274dfa385276e53', 'c74c96010fee4a1d8dbae0b8b02f94ea') AND ftd.F_DeleteMark = 0)
        ) AS lp,
        a1.fund AS fund,
        NULL AS spv,
        NULL AS Sub_fund,
        NULL AS company,
        ftd.received_date AS transactiondate,
        bd.F_FullName AS transactiontype,
        ftd.amount AS amount,
				COALESCE(ftd.capital,0) +COALESCE(ftd.uninvested,0) as capital,
				COALESCE(ftd.earning,0)+COALESCE(ftd.dividend,0)+COALESCE(ftd.penalty,0)+COALESCE(ftd.others,0) as profit,
				COALESCE(ftd.dividend,0) as dividend,
        NULL as scene_tag
    FROM 
        fund_transaction_detail ftd
        -- 左连接 a1 表，连接条件是 a1.f_id 等于 ftd.fof_out 且 ftd.F_DeleteMark 为 0
        LEFT JOIN a1 ON a1.f_id = ftd.direct_in AND ftd.F_DeleteMark = 0
        -- 左连接 dsai.base_dictionarydata 表，连接条件是 bd.f_id 等于 ftd.transaction_type
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ftd.transaction_type
    WHERE 
        ftd.direct_in IS NOT NULL and ftd.direct_in <>'' 
				AND ftd.F_DeleteMark = 0 
				and ftd.received_date is not null  
				and ftd.transaction_type in ('3bbb016827a54e0eb274dfa385276e53','c74c96010fee4a1d8dbae0b8b02f94ea','44c911b06f5b43129e1bfa681d71c7aa') 
				AND ((ftd.lp_out IS NOT NULL and ftd.lp_out  <>'') OR (ftd.gp_out IS NOT NULL and ftd.gp_out  <>'' ) OR (ftd.fof_out IS NOT NULL and ftd.fof_out  <>'' )) 
				and date(ftd.received_date) <= (SELECT target_date FROM input_params) 
),
-- 母基金对项目累计实缴，当月实缴，累计退出本金，当月退出本金，当月退出金额
fof_d as (
SELECT fund,spv,company,sum(case when transactiontype ='实缴' then COALESCE(amount,0) else 0 end) as paid,
sum(case when DATE_FORMAT(transactiondate, '%Y-%m') = DATE_FORMAT((SELECT target_date FROM input_params), '%Y-%m') and transactiontype ='实缴' then  COALESCE(amount,0) else 0 end ) as paid_th,
sum(case when transactiontype in('分配' ,'转入') then  COALESCE(capital,0) else 0 end ) as exit_capital,
sum(case when DATE_FORMAT(transactiondate, '%Y-%m') = DATE_FORMAT((SELECT target_date FROM input_params), '%Y-%m') and transactiontype in('分配' ,'转入') then  COALESCE(capital,0) else 0 end ) as exit_capital_th,
sum(case when DATE_FORMAT(transactiondate, '%Y-%m') = DATE_FORMAT((SELECT target_date FROM input_params), '%Y-%m') and transactiontype in('分配' ,'转入') then  COALESCE(amount,0) else 0 end ) as exit_th
 from  a2 where fund is not null and company is not null 
 GROUP BY 1,2,3),
 -- 直投基金对项目累计实缴，当月实缴，累计退出本金，当月退出本金，当月退出金额
d_d as (
SELECT fund,spv,company,
sum(case when transactiontype ='出资' then COALESCE(amount,0) else 0 end) - sum(case when transactiontype ='债转股回收' then COALESCE(amount,0) else 0 end) as paid,
sum(case when DATE_FORMAT(transactiondate, '%Y-%m') = DATE_FORMAT((SELECT target_date FROM input_params), '%Y-%m') and transactiontype = '出资' then  COALESCE(amount,0) else 0 end ) as paid_th,
sum(case when transactiontype = '退出' then  COALESCE(capital,0) else 0 end ) as exit_capital,
sum(case when DATE_FORMAT(transactiondate, '%Y-%m') = DATE_FORMAT((SELECT target_date FROM input_params), '%Y-%m') and  transactiontype = '退出' then  COALESCE(capital,0) else 0 end ) as exit_capital_th,
sum(case when DATE_FORMAT(transactiondate, '%Y-%m') = DATE_FORMAT((SELECT target_date FROM input_params), '%Y-%m') and transactiontype = '退出' then  COALESCE(amount,0) else 0 end ) as exit_th
from  a2 where fund is not null and company is not null and spv is null 
GROUP BY 1,2,3),
-- 定义公共表表达式 a3 - 母基金穿透估值-对项目 由于每月月底生成，除非估值有调整数据不对，否则都是正常数据
a3 AS (
   SELECT 
    a1.f_id,
    null as lp,
    a1.fund AS fund,
    spv.f_name AS SPV,
    NULL AS Sub_fund,
    ic.f_name AS company,
    CASE 
        WHEN date(pp.valuation_date) = (SELECT target_date FROM input_params) 
            THEN date(pp.valuation_date) 
        ELSE (SELECT target_date FROM input_params) 
    END AS transactiondate,
    '未实现价值' AS transactiontype,
    pp.fairvaluebase AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
FROM (
    SELECT 
        fof_out,
        spv_in,
        company_id,
        valuation_date,
        fairvaluebase,
        if_audit,
        ROW_NUMBER() OVER (
            PARTITION BY fof_out, spv_in, company_id
            ORDER BY  valuation_date DESC,fairvaluebase DESC,
						   CASE 
                    WHEN if_audit = '5d4127ae347a4891a500c2204547f139' THEN 1
                    ELSE 2  END
        ) as rn
    FROM 
        penertrationprojectvaluation
    WHERE 
        f_deletemark = 0 
        AND date(valuation_date) <= (SELECT target_date FROM input_params)
) pp
left JOIN a1 ON a1.f_id = pp.fof_out
LEFT JOIN spv_management spv ON spv.f_id = pp.spv_in
LEFT JOIN invested_company ic ON ic.f_id = pp.company_id
WHERE 
    pp.rn = 1
    AND pp.valuation_date is not null 
		AND date(pp.valuation_date) <= (SELECT target_date FROM input_params)
),
a3_new0 as (
    -- 本月新项目投资,累计出资=本月出资>0,本期退出=0
    SELECT 
    a1.f_id,
    null as lp,
    fof_d.fund AS fund,
    fof_d.spv AS SPV,
    NULL AS Sub_fund,
    fof_d.company AS company,
     (SELECT target_date FROM input_params) AS transactiondate,
    '未实现价值' AS transactiontype,
    ROUND(COALESCE(paid_th,0),2) AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM fof_d
    LEFT JOIN a1 on a1.fund = fof_d.fund
where not EXISTS ( SELECT DISTINCT fund,spv,company from  a3 where a3.fund  =fof_d.fund and a3.company  =fof_d.company) and fof_d.paid = fof_d.paid_th and fof_d.paid_th > 0 and fof_d.exit_capital_th = 0 

  -- 本月项目新增资 ,累计出资>本月出资>0，本期退出=0
 union all 
    SELECT 
    a1.f_id,
    null as lp,
    fof_d.fund AS fund,
    fof_d.spv AS SPV,
    NULL AS Sub_fund,
    fof_d.company AS company,
     (SELECT target_date FROM input_params) AS transactiondate,
    '未实现价值' AS transactiontype,
    ROUND((COALESCE(a3.amount,0) +  COALESCE(fof_d.paid_th,0)),2) AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM fof_d
    LEFT JOIN a1 on a1.fund = fof_d.fund
    LEFT JOIN a3 on a3.fund = fof_d.fund and a3.company = fof_d.company
where fof_d.paid > fof_d.paid_th and fof_d.paid_th > 0 and fof_d.exit_capital_th = 0 

  -- 本月项目新退出 ,累计出资>本月出资=0，本期退出本金>0
 union all 
    SELECT 
    a1.f_id,
    null as lp,
    fof_d.fund AS fund,
    fof_d.spv AS SPV,
    NULL AS Sub_fund,
    fof_d.company AS company,
     (SELECT target_date FROM input_params) AS transactiondate,
    '未实现价值' AS transactiontype,
    ROUND(COALESCE(fof_d.exit_th,0) + (1- COALESCE(fof_d.exit_capital_th,0)/(COALESCE(fof_d.exit_capital,1) -COALESCE(fof_d.exit_capital_th,0)))*COALESCE(a3.amount,0),2)  AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM fof_d
    LEFT JOIN a1 on a1.fund = fof_d.fund
    LEFT JOIN a3 on a3.fund = fof_d.fund and a3.company = fof_d.company
where fof_d.paid > fof_d.paid_th and fof_d.paid_th =0 and fof_d.exit_capital_th >0 
) ,
-- 母基金估值择优（对齐生产）：当月有 a3_new0 调整则用调整值，否则用当月原始 a3
a3_new AS (
    SELECT 
        f_id,lp,fund,SPV,Sub_fund,company,transactiondate,transactiontype,amount,capital,profit,dividend,
        NULL as scene_tag
    FROM a3
    WHERE DATE_FORMAT(transactiondate,'%Y-%m') = DATE_FORMAT((SELECT target_date FROM input_params),'%Y-%m')
    AND NOT EXISTS (
        SELECT 1 FROM a3_new0
        WHERE a3.f_id = a3_new0.f_id
          AND a3.fund = a3_new0.fund
          AND a3.company = a3_new0.company
          AND a3.SPV <=> a3_new0.SPV
          AND DATE_FORMAT(a3.transactiondate,'%Y-%m') = DATE_FORMAT((SELECT target_date FROM input_params),'%Y-%m')
    )

    UNION ALL

    SELECT 
        f_id,lp,fund,SPV,Sub_fund,company,transactiondate,transactiontype,amount,capital,profit,dividend,
        NULL as scene_tag
    FROM a3_new0
),
-- 母基金的估值数据
av as(
SELECT
f_id,
fund,
sum(amount) as amount,
sum(capital) as capital,
sum(profit) as profit
FROM a3_new 
GROUP BY 1,2
),
-- 定义公共表表达式 a6 -直投基金项目估值
a6 AS (
    SELECT 
    a1.f_id,
    null as lp,
    a1.fund AS fund,
    NULL AS SPV,
    NULL AS Sub_fund,
    ic.f_name AS company,
    CASE 
        WHEN date(pv.valuation_date) = (SELECT target_date FROM input_params) 
            THEN date(pv.valuation_date) 
        ELSE (SELECT target_date FROM input_params) 
    END AS transactiondate,
    '未实现价值' AS transactiontype,
    pv.fairvaluebase AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
FROM (
SELECT 
        direct_id,
        company_id,
        valuation_date,
        fairvaluebase,
        audit,
        ROW_NUMBER() OVER (
            PARTITION BY direct_id, company_id
            ORDER BY 
                -- 按 valuation_date 降序排序，优先取日期大的
                valuation_date DESC,fairvaluebase DESC,
                -- 若日期相同，audit 满足条件的排在前面
                CASE 
                    WHEN audit = '5d4127ae347a4891a500c2204547f139' THEN 1
                    ELSE 2
                END
        ) as rn
    FROM 
        project_valuation pv
    WHERE 
        pv.f_deletemark = 0
        AND date(valuation_date) <= (SELECT target_date FROM input_params)  and direct_id is not null
) pv
JOIN a1 ON a1.f_id = pv.direct_id
LEFT JOIN invested_company ic ON ic.f_id = pv.company_id 
WHERE 
    pv.rn = 1
    AND pv.valuation_date is not null 
    AND date(pv.valuation_date) <= (SELECT target_date FROM input_params)
),
a6_new0 as (
-- 本月新项目投资,累计出资=本月出资>0,本期退出=0
    SELECT 
    a1.f_id,
    null as lp,
    d_d.fund AS fund,
    null AS SPV,
    NULL AS Sub_fund,
    d_d.company AS company,
     (SELECT target_date FROM input_params) AS transactiondate,
    '未实现价值' AS transactiontype,
    ROUND(COALESCE(paid_th,0),2) AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM d_d
    LEFT JOIN a1 on a1.fund = d_d.fund
where not EXISTS ( SELECT DISTINCT fund,spv,company from  a6 where a6.fund  =d_d.fund and a6.company  =d_d.company) and d_d.paid = d_d.paid_th and d_d.paid_th > 0 and d_d.exit_capital_th = 0 

  -- 本月项目新增资 ,累计出资>本月出资>0，本期退出=0
 union all 
    SELECT 
    a1.f_id,
    null as lp,
    d_d.fund AS fund,
    null AS SPV,
    NULL AS Sub_fund,
    d_d.company AS company,
     (SELECT target_date FROM input_params) AS transactiondate,
    '未实现价值' AS transactiontype,
    ROUND((COALESCE(a6.amount,0) +  COALESCE(d_d.paid_th,0)),2) AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM d_d
    LEFT JOIN a1 on a1.fund = d_d.fund
    LEFT JOIN a6 on a6.fund = d_d.fund and a6.company = d_d.company
where d_d.paid > d_d.paid_th and d_d.paid_th > 0 and d_d.exit_capital_th = 0 

  -- 本月项目新退出 ,累计出资>本月出资=0，本期退出本金>0
 union all 
    SELECT 
    a1.f_id,
    null as lp,
    d_d.fund AS fund,
    null AS SPV,
    NULL AS Sub_fund,
    d_d.company AS company,
     (SELECT target_date FROM input_params) AS transactiondate,
    '未实现价值' AS transactiontype,
    ROUND(COALESCE(d_d.exit_th,0) + (1- COALESCE(d_d.exit_capital_th,0)/(COALESCE(d_d.exit_capital,1) -COALESCE(d_d.exit_capital_th,0)))*COALESCE(a6.amount,0),2)  AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM d_d
    LEFT JOIN a1 on a1.fund = d_d.fund
    LEFT JOIN a6 on a6.fund = d_d.fund and a6.company = d_d.company
where d_d.paid > d_d.paid_th and d_d.paid_th =0 and d_d.exit_capital_th >0 
),
-- 直投估值择优（对齐生产）：当月有 a6_new0 调整则用调整值，否则用当月原始 a6
a6_new as (
SELECT 
        f_id,lp,fund,SPV,Sub_fund,company,transactiondate,transactiontype,amount,capital,profit,dividend,
        NULL as scene_tag
    FROM a6
    WHERE DATE_FORMAT(transactiondate,'%Y-%m') = DATE_FORMAT((SELECT target_date FROM input_params),'%Y-%m')
    AND NOT EXISTS (
        SELECT 1 FROM a6_new0
        WHERE a6.f_id = a6_new0.f_id
          AND a6.fund = a6_new0.fund
          AND a6.company = a6_new0.company
          AND DATE_FORMAT(a6.transactiondate,'%Y-%m') = DATE_FORMAT((SELECT target_date FROM input_params),'%Y-%m')
    )

    UNION ALL

    SELECT 
        f_id,lp,fund,SPV,Sub_fund,company,transactiondate,transactiontype,amount,capital,profit,dividend,
        NULL as scene_tag
    FROM a6_new0
),
-- 直投基金本月未实现价值
av1 as (
SELECT
f_id,
fund,
sum(amount) as amount,
sum(capital) as capital,
sum(profit) as profit ,
sum(dividend) as dividend 
from a6_new
GROUP BY 1,2
),
-- 母基金投资子基金资本账户余额- 动态调整余额
a5 AS (
SELECT 
    a1.f_id,
    NULL AS lp,
    a1.fund AS fund,
    NULL AS SPV,
    sf.f_name AS Sub_fund,
    NULL AS company,
    CASE WHEN DATE(ca.accrual_time) = (SELECT target_date FROM input_params) THEN DATE(ca.accrual_time) ELSE (SELECT target_date FROM input_params) END AS transactiondate,
    '未实现价值' AS transactiontype,
    CASE when  COALESCE(ca.ending_fair_value ,0) = 0 then 0
        WHEN DATE(ca.accrual_time) <> (SELECT target_date FROM input_params) THEN 
            COALESCE(ca.ending_fair_value ,0)
            + SUM(CASE WHEN ftd.transaction_type = '3bbb016827a54e0eb274dfa385276e53' AND DATE(ftd.received_date) >= DATE(ca.accrual_time) AND DATE(ftd.received_date) < (SELECT target_date FROM input_params) THEN ftd.amount ELSE 0 END) 
            - SUM(CASE WHEN ftd.transaction_type IN ('c74c96010fee4a1d8dbae0b8b02f94ea', '44c911b06f5b43129e1bfa681d71c7aa') AND DATE(ftd.received_date) > DATE(ca.accrual_time) AND DATE(ftd.received_date) < (SELECT target_date FROM input_params) THEN ftd.amount ELSE 0 END)
        ELSE ca.ending_fair_value  
    END AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
FROM (
    SELECT 
		    f_id,
        fof_id,
        sub_fund_id,
        accrual_time
    FROM (
        SELECT 
            fof_id,
            sub_fund_id,
            accrual_time,
						f_id,
            ROW_NUMBER() OVER (
                PARTITION BY fof_id, sub_fund_id 
                ORDER BY 
								accrual_time DESC,
                    CASE WHEN if_audit = '5d4127ae347a4891a500c2204547f139' THEN 0 ELSE 1 END
            ) AS rn
        FROM 
            capital_account
        WHERE 
            F_DeleteMark = 0
            AND sub_fund_id IS NOT NULL
            AND spv_id IS NULL
            AND fof_id IS NOT NULL
            AND fof_id <> ''
            AND DATE(accrual_time) <= DATE((SELECT target_date FROM input_params))
    ) ranked
    WHERE rn = 1
) max_dates
JOIN capital_account ca ON 
    ca.f_id = max_dates.f_id 
    AND ca.sub_fund_id = max_dates.sub_fund_id 
    AND ca.accrual_time = max_dates.accrual_time
    AND ca.F_DeleteMark = 0
JOIN a1 ON a1.f_id = ca.fof_id
LEFT JOIN sub_fund_management sf ON sf.f_id = ca.sub_fund_id
LEFT JOIN fund_transaction_detail ftd ON 
    ftd.F_DeleteMark = 0 
    AND ftd.sub_fund_in = ca.sub_fund_id 
    AND ftd.fof_out = ca.fof_id
WHERE 
    ca.accrual_time IS NOT NULL 
    AND DATE(ca.accrual_time) <= (SELECT target_date FROM input_params)
GROUP BY 
    a1.f_id, 
    a1.fund,
    sf.f_name,
    ca.accrual_time, 
    ca.ending_fair_value
		), 
-- 在时间范围内定义子基金范围
a51 as (
SELECT  ftd.fof_out as f_id,
        NULL AS lp,
				case when fof.f_name = '长三角协同引领基金' then '长三角二期' else fof.f_name end as fund,
				NULL AS SPV,
        sf.f_name as sub_fund , 
        NULL AS company,
				null as transactiondate,
				'未实现价值' AS transactiontype,
				SUM(CASE WHEN ftd.transaction_type = '3bbb016827a54e0eb274dfa385276e53' and date(ftd.received_date) <=(SELECT target_date FROM input_params) THEN ftd.amount ELSE 0 END) as amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
				FROM fund_transaction_detail ftd
LEFT JOIN sub_fund_management sf ON ftd.sub_fund_in =sf.f_id and sf.F_DeleteMark = 0 
LEFT JOIN fof_fund_management fof ON ftd.fof_out =fof.f_id and fof.F_DeleteMark = 0
where 
ftd.received_date is not NULL
and date(ftd.received_date) <= (SELECT target_date FROM input_params)
and ftd.F_DeleteMark = 0  
and ftd.sub_fund_in is not null and ftd.sub_fund_in <>''
GROUP BY
fof.f_name,
ftd.fof_out,
sf.f_name
),
a52 AS(
SELECT 
    COALESCE(a51.f_id, NULL) AS f_id,
    COALESCE(a51.lp, NULL) AS lp,
    COALESCE(a51.fund, a5.fund) AS fund,
    COALESCE(a51.SPV, NULL) AS SPV,
    a51.sub_fund,
    COALESCE(a51.company, NULL) AS company,
    COALESCE(a5.transactiondate, (SELECT target_date FROM input_params)) AS transactiondate,
    COALESCE(a5.transactiontype, '未实现价值') AS transactiontype,
    CASE 
        WHEN a5.amount is not null then a5.amount
        ELSE 
            a51.amount
    END AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
FROM 
    a51
LEFT JOIN 
    a5 ON a51.sub_fund = a5.Sub_fund AND a51.fund = a5.fund),
-- 合并本月子基金资本账户
a53 as (
SELECT 
f_id,
fund,
SUM(amount) AS sunrealized 
FROM a52 
GROUP BY 1,2
),
-- 查上个月的资本账户总额
a54 as (
SELECT 
a1.f_id as f_id, 
a1.fund as fund,
SUM(COALESCE(transaction_amount,0)) as sunrealized
FROM 
 b_transaction b
 LEFT JOIN a1 on a1.fund =b.fund 
 where b.version = (SELECT last_month_version FROM last_month_version) 
 and b.lp is null and b.F_DeleteMark = 0  
 and sub_fund is not NULL and spv is null and b.transaction_type = '未实现价值' and a1.fund is not null
 GROUP BY 1,2
),
fof_cf as (
SELECT 
        a1.f_id,
        case when date(ca.accrual_time) = (SELECT target_date FROM input_params) then date(ca.accrual_time) else (SELECT target_date FROM input_params) END AS transactiondate,
        COALESCE(SUM(
                CASE 
                    WHEN ftd.transaction_type = '3bbb016827a54e0eb274dfa385276e53' 
                    THEN ftd.amount 
                    ELSE 0 
                END
            ) ,0) as lp_paid
				, COALESCE(SUM(
                CASE 
                    WHEN ftd.transaction_type IN ('c74c96010fee4a1d8dbae0b8b02f94ea', '44c911b06f5b43129e1bfa681d71c7aa')
                    THEN ftd.amount 
                    ELSE 0 
                END
            ),0) as lp_dis
   FROM (
SELECT 
    f_id,
    fof_id,
    accrual_time
		 FROM (
        SELECT 
				f_id,
            fof_id,
            accrual_time,
    ROW_NUMBER() OVER (
        PARTITION BY fof_id 
        ORDER BY 
            accrual_time DESC,  -- 先按 accrual_time 降序排列
            CASE WHEN if_audit = '5d4127ae347a4891a500c2204547f139' THEN 0 ELSE 1 END  -- 对于日期相同的数据，符合条件的排前面
    ) as rn
FROM 
    capital_account
WHERE 
    F_DeleteMark = 0
    AND sub_fund_id IS NULL
    AND spv_id IS NULL
    AND fof_id IS NOT NULL
    AND fof_id <> ''
    AND DATE(accrual_time) <=DATE((SELECT target_date FROM input_params))
    ) ranked
    WHERE rn = 1
) max_dates
LEFT JOIN capital_account ca ON ca.f_id = max_dates.f_id AND ca.sub_fund_id IS NULL AND ca.spv_id IS NULL
    AND ca.fof_id IS NOT NULL AND ca.fof_id <> '' AND ca.accrual_time = max_dates.accrual_time
    AND ca.F_DeleteMark = 0
LEFT JOIN a1 ON a1.f_id = ca.fof_id
LEFT JOIN fund_transaction_detail ftd ON ftd.fof_in = ca.fof_id AND ftd.F_DeleteMark = 0  AND DATE(ftd.received_date) > DATE(ca.accrual_time)  AND DATE(ftd.received_date) <= (SELECT target_date FROM input_params) and ftd.fof_IN is not null 
WHERE ca.accrual_time IS NOT NULL AND DATE(ca.accrual_time) <= (SELECT target_date FROM input_params) 
GROUP BY 
a1.f_id,a1.fund,ca.accrual_time
),
-- 定义公共表表达式 a4 --母基金、直投基金资本账户 需要动态做调整，+期间实缴-期间分配
a4 AS (
    -- 母基金的资本账户余额
   SELECT 
        a1.f_id,
        NULL AS lp,
        a1.fund AS fund,
        NULL AS SPV,
        NULL AS Sub_fund,
        NULL AS company,
        case when date(ca.accrual_time) = (SELECT target_date FROM input_params) then date(ca.accrual_time) else (SELECT target_date FROM input_params) END AS transactiondate,
        '未实现价值' AS transactiontype,
    CASE 
        WHEN DATE(ca.accrual_time) < (SELECT target_date FROM input_params) THEN 
            COALESCE(ca.ending_fair_value ,0)
						-- 加LP实缴,减LP分配
						+fof_cf.lp_paid - fof_cf.lp_dis
						-- 加直投本月估值 -直投上估值 +子基金资本账户本月 - 子基金资本账户上月
						+ COALESCE(av.amount,0) - COALESCE(cv.unrealized,0) +  COALESCE(a53.sunrealized,0)- COALESCE(a54.sunrealized,0)
						-- 减母基金实缴
						-COALESCE(SUM(  DISTINCT
                CASE 
                    WHEN ftd1.transaction_type = '3bbb016827a54e0eb274dfa385276e53' 
                   THEN ftd1.amount 
                    ELSE 0 
                END
            ),0)
						-- 加母基金退出
						+ COALESCE(SUM(  DISTINCT
                CASE 
                    WHEN ftd1.transaction_type IN ('c74c96010fee4a1d8dbae0b8b02f94ea', '44c911b06f5b43129e1bfa681d71c7aa')
                    THEN ftd1.amount 
                    ELSE 0 
                END
            ),0)
        ELSE COALESCE(ca.ending_fair_value  ,0)
    END AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
   FROM (
SELECT 
    f_id,
    fof_id,
    accrual_time
		 FROM (
        SELECT 
				f_id,
            fof_id,
            accrual_time,
    ROW_NUMBER() OVER (
        PARTITION BY fof_id 
        ORDER BY 
            accrual_time DESC,  -- 先按 accrual_time 降序排列
            CASE WHEN if_audit = '5d4127ae347a4891a500c2204547f139' THEN 0 ELSE 1 END  -- 对于日期相同的数据，符合条件的排前面
    ) as rn
FROM 
    capital_account
WHERE 
    F_DeleteMark = 0
    AND sub_fund_id IS NULL
    AND spv_id IS NULL
    AND fof_id IS NOT NULL
    AND fof_id <> ''
    AND DATE(accrual_time) <=DATE((SELECT target_date FROM input_params))
    ) ranked
    WHERE rn = 1
) max_dates
LEFT JOIN capital_account ca ON ca.f_id = max_dates.f_id AND ca.sub_fund_id IS NULL AND ca.spv_id IS NULL
    AND ca.fof_id IS NOT NULL AND ca.fof_id <> '' AND ca.accrual_time = max_dates.accrual_time
    AND ca.F_DeleteMark = 0
LEFT JOIN a1 ON a1.f_id = ca.fof_id
LEFT JOIN av on av.f_id = ca.fof_id
LEFT JOIN cv on cv.f_id = ca.fof_id
LEFT JOIN a53 on a53.f_id = ca.fof_id
LEFT JOIN a54 on a54.f_id = ca.fof_id
LEFT JOIN fof_cf on fof_cf.f_id = ca.fof_id
LEFT JOIN fund_transaction_detail ftd1 ON ftd1.fof_out = ca.fof_id AND ftd1.F_DeleteMark = 0  AND DATE(ftd1.received_date) >= (SELECT first_date FROM input_params) AND DATE(ftd1.received_date) <= (SELECT target_date FROM input_params) AND ftd1.fof_out is not null and ftd1.direct_in is null
WHERE ca.accrual_time IS NOT NULL AND DATE(ca.accrual_time) <= (SELECT target_date FROM input_params) 
GROUP BY 
a1.f_id,a1.fund,ca.accrual_time,ca.ending_fair_value,av.amount,cv.unrealized,a53.sunrealized,a54.sunrealized,fof_cf.lp_paid, fof_cf.lp_dis

    UNION ALL

    -- 直投基金的资本账户余额
    SELECT 
    a1.f_id,
    NULL AS lp,
    a1.fund AS fund,
    NULL AS SPV,
    NULL AS Sub_fund,
    NULL AS company,
    CASE 
        WHEN DATE(ca.accrual_time) = (SELECT target_date FROM input_params) THEN DATE(ca.accrual_time)
        ELSE (SELECT target_date FROM input_params) 
    END AS transactiondate,
    '未实现价值' AS transactiontype,
    CASE 
        WHEN DATE(ca.accrual_time) < (SELECT target_date FROM input_params) THEN 
            ca.ending_fair_value 
            + SUM(  DISTINCT
                CASE 
                    WHEN ftd.transaction_type = '3bbb016827a54e0eb274dfa385276e53' 
                        AND DATE(ftd.received_date) > DATE(ca.accrual_time)  
                        AND DATE(ftd.received_date) <= (SELECT target_date FROM input_params) 
                    THEN ftd.amount 
                    ELSE 0 
                END
            ) 
            - SUM(  DISTINCT
                CASE 
                    WHEN ftd.transaction_type IN ('c74c96010fee4a1d8dbae0b8b02f94ea', '44c911b06f5b43129e1bfa681d71c7aa')
                        AND DATE(ftd.received_date) > DATE(ca.accrual_time)  
                        AND DATE(ftd.received_date) <= (SELECT target_date FROM input_params) 
                    THEN ftd.amount 
                    ELSE 0 
                END
            )
						+ COALESCE(av1.amount,0) - COALESCE(cv.unrealized,0) 
						+ sum(  DISTINCT case when ptd.transaction_type in ('d199612214994bd9a6f838f98670ed3e','2dc8bb7c38324215bbf5418afd0b0c81')  
						AND DATE(ptd.transaction_date) > DATE(ca.accrual_time)  
            AND DATE(ptd.transaction_date) <= (SELECT target_date FROM input_params) 
						and ptd.receive_side is not null and ptd.transaction_date is not null
						then COALESCE(ptd.exit_cost,0)
						else 0 end)
						- sum(  DISTINCT case when ptd.transaction_type = '4c5ec4175d354e728f28f3fee8ad53e3'  
						AND DATE(ptd.transaction_date) > DATE(ca.accrual_time)  
            AND DATE(ptd.transaction_date) <= (SELECT target_date FROM input_params) 
						and ptd.receive_side is not null and ptd.transaction_date is not null
						then COALESCE(ptd.transaction_amount,0)
						else 0 end)
        ELSE ca.ending_fair_value  
    END AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
FROM (
    SELECT 
		f_id,
        direct_id,
        accrual_time
    FROM (
        SELECT 
				f_id,
            direct_id,
            accrual_time,
            ROW_NUMBER() OVER (
                PARTITION BY direct_id 
                ORDER BY 
								accrual_time DESC,
                    CASE WHEN if_audit = '5d4127ae347a4891a500c2204547f139' THEN 0 ELSE 1 END
            ) AS rn
        FROM 
            capital_account
        WHERE 
            F_DeleteMark = 0
            AND sub_fund_id IS NULL
            AND spv_id IS NULL
            AND direct_id IS NOT NULL
            AND direct_id <> ''
            AND DATE(accrual_time) <= DATE((SELECT target_date FROM input_params))
    ) ranked
    WHERE rn = 1
) max_dates
JOIN capital_account ca ON 
    ca.f_id = max_dates.f_id 
    AND ca.F_DeleteMark = 0
    AND ca.accrual_time = max_dates.accrual_time
JOIN a1 ON a1.f_id = ca.direct_id
LEFT JOIN fund_transaction_detail ftd ON ftd.direct_in = ca.direct_id AND ftd.F_DeleteMark = 0
LEFT JOIN av1 on av1.f_id = ca.direct_id
LEFT JOIN cv on cv.f_id = ca.direct_id
LEFT JOIN project_transaction_detail ptd on ptd.direct_out = ca.direct_id and ptd.F_DeleteMark= 0 and ptd.direct_out is not NULL and ptd.receive_side is not null and ptd.transaction_date is not null
WHERE 
    ca.accrual_time IS NOT NULL 
    AND DATE(ca.accrual_time) <= (SELECT target_date FROM input_params)
GROUP BY 
    a1.f_id, 
    a1.fund,
    ca.accrual_time, 
    ca.ending_fair_value,
		av1.amount, 
		cv.unrealized
),

-- 定义公共表表达式 a7 -- 母基金对子基金认缴
a7 AS ( 
-- 累计实缴看合伙人名录
    SELECT 
        a1.f_id,
				NULL as lp,
        a1.fund AS fund,
        NULL AS SPV,
        sf.f_name AS Sub_fund,
        null AS company,
        date(fr.sign_date)  AS transactiondate,
        '认缴' AS transactiontype,
        fr.subscription_amount AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM fundraising fr
		LEFT JOIN a1 ON a1.f_id = fr.fof_out
    LEFT JOIN sub_fund_management sf on sf.f_id = fr.sub_fund_in and sf.F_DeleteMark = 0 
		where 
		fr.sign_date is not null and date(fr.sign_date) <=(SELECT target_date FROM input_params) 
		and fr.F_DeleteMark = 0 
		and fr.fof_out is not null  and fr.fof_out <>'' 
		and fr.sub_fund_in is not NULL and fr.sub_fund_in <>''
		
		union all 
		
		SELECT 
        a1.f_id,
				NULL as lp,
        a1.fund AS fund,
        NULL AS SPV,
        sf.f_name AS Sub_fund,
        null AS company,
        date(ftd.received_date)  AS transactiondate,
        '认缴' AS transactiontype,
        -1*ftd.transfercapital AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM fund_transaction_detail  ftd
		LEFT JOIN a1 ON a1.f_id = ftd.fof_out
    LEFT JOIN sub_fund_management sf on sf.f_id = ftd.sub_fund_in and sf.F_DeleteMark = 0 
		where 
		ftd.fof_out is not null and ftd.fof_out <>''
		and ftd.received_date is not null 
		and date(ftd.received_date) <=(SELECT target_date FROM input_params) 
		and ftd.F_DeleteMark = 0  
		and ftd.sub_fund_in is not NULL  and ftd.sub_fund_in <>'' 
		and ftd.transaction_type ='44c911b06f5b43129e1bfa681d71c7aa' 
		and ftd.transfercapital >0
		),
-- 定义公共表表达式 a8 -- 母基金直投认缴
a8 as (
     SELECT 
        a1.f_id,
				null as lp,
        a1.fund AS fund,
        spv.f_name AS SPV,
        null AS Sub_fund,
				IC.F_NAME AS company,
        ftd.received_date AS transactiondate,
        '认缴' AS transactiontype,
        ftd.amount AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM 
        fund_transaction_detail ftd
        -- 左连接 a1 表，连接条件是 a1.f_id 等于 ftd.fof_out 且 ftd.F_DeleteMark 为 0
        LEFT JOIN a1 ON a1.f_id = ftd.fof_out AND ftd.F_DeleteMark = 0
        -- 左连接 sub_fund_management 表，连接条件是 sf.f_id 等于 ftd.sub_fund_in 且 sf.F_DeleteMark 为 0
        LEFT JOIN spv_management spv ON spv.f_id = ftd.spv_in AND spv.F_DeleteMark = 0
        -- 左连接 dsai.base_dictionarydata 表，连接条件是 bd.f_id 等于 ftd.transaction_type
				LEFT JOIN pre_investment pi on pi.f_id =ftd.project_id and pi.F_DeleteMark = 0
				LEFT JOIN invested_company ic on ic.f_id = pi.company_id and ic.F_DeleteMark = 0
    WHERE 
        ftd.fof_out IS NOT NULL and ftd.fof_out <>''
				AND ftd.F_DeleteMark = 0 
				and ftd.received_date is not null 
				and ftd.transaction_type = '3bbb016827a54e0eb274dfa385276e53' 
				and ftd.spv_in is not null AND FTD.SPV_IN <>''
				and ftd.project_id is not NULL
				and date(ftd.received_date) <= (SELECT target_date FROM input_params)
),
-- 定义公共表表达式 a9 -- 直投基金直投实缴
a9 as (
SELECT
        a1.f_id,
				null as lp,
        a1.fund AS fund,
        NULL AS spv,
        NULL AS Sub_fund,
        ic.f_name AS company,
        ptd.transaction_date  AS transactiondate,
        '认缴' AS transactiontype,
        ptd.transaction_amount AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM 
        project_transaction_detail AS ptd
        -- 左连接 a1 表，连接条件是 a1.f_id 等于 ptd.direct_out
        LEFT JOIN a1 ON a1.f_id = ptd.direct_out 
        -- 左连接 invested_company 表，连接条件是 ic.f_id 等于 ptd.receive_side 且 ic.F_DeleteMark 为 0
        LEFT JOIN invested_company ic ON ic.f_id = ptd.receive_side AND ic.F_DeleteMark = 0 
        -- 左连接 dsai.base_dictionarydata 表，连接条件是 bd.f_id 等于 ptd.transaction_type
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ptd.transaction_type 
    WHERE 
        ptd.direct_out IS NOT NULL and ptd.direct_out <>'' 
				AND ptd.F_DeleteMark = 0 
				and ptd.transaction_type = '4c5ec4175d354e728f28f3fee8ad53e3' 
				and ptd.receive_side is not NULL and ptd.receive_side <>''
				and ptd.transaction_date is not null  
				and date(ptd.transaction_date) <= (SELECT target_date FROM input_params)
),
a10 as (
 -- 母基金LP认缴
  SELECT
        a1.f_id,
				COALESCE(
            (SELECT lp.f_name FROM lp WHERE lp.f_id = fr.lp_out AND fr.fof_in is not null AND fr.fof_in<>'' AND fr.F_DeleteMark = 0),
            (SELECT gp.f_name FROM gp WHERE gp.f_id = fr.gp_out AND fr.fof_in is not null AND fr.fof_in<>'' AND fr.F_DeleteMark = 0)
        ) AS lp,
        a1.fund AS fund,
        NULL AS spv,
        NULL AS Sub_fund,
        NULL AS company,
        DATE(fr.sign_date) AS transactiondate,
        '认缴' AS transactiontype,
        fr.subscription_amount AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM 
        fundraising fr
        LEFT JOIN a1 ON a1.f_id = fr.fof_in AND fr.F_DeleteMark = 0
    WHERE 
        fr.fof_in IS NOT NULL AND fr.fof_in <>''
				AND fr.F_DeleteMark = 0  
				AND ((fr.lp_out IS NOT NULL and fr.lp_out  <>'') OR (fr.gp_out IS NOT NULL and fr.gp_out  <>'' )) 
				and fr.sign_date is not null
				and date(fr.sign_date) <= (SELECT target_date FROM input_params)  
				union ALL
-- 直投基金LP认缴
  SELECT
        a1.f_id,
				COALESCE(
            (SELECT lp.f_name FROM lp WHERE lp.f_id = fr.lp_out AND fr.direct_in = a1.f_id AND fr.direct_in is not null AND fr.direct_in <>'' AND fr.F_DeleteMark = 0),
            (SELECT gp.f_name FROM gp WHERE gp.f_id = fr.gp_out AND fr.direct_in = a1.f_id AND fr.direct_in is not null AND fr.direct_in <>'' AND fr.F_DeleteMark = 0),
						(SELECT fof.f_name FROM fof_fund_management fof WHERE fof.f_id = fr.fof_out AND fr.direct_in = a1.f_id AND fr.direct_in is not null AND fr.direct_in <>'' AND fr.F_DeleteMark = 0)
        ) AS lp,
        a1.fund AS fund,
        NULL AS spv,
        NULL AS Sub_fund,
        NULL AS company,
        DATE(fr.sign_date) AS transactiondate,
        '认缴' AS transactiontype,
        fr.subscription_amount AS amount,
				0 as capital,
				0 as profit,
				0 as dividend,
        NULL as scene_tag
    FROM 
         fundraising fr
        LEFT JOIN a1 ON a1.f_id = fr.direct_in AND fr.F_DeleteMark = 0
    WHERE 
        fr.direct_in IS NOT NULL AND fr.direct_in <>''
				AND fr.F_DeleteMark = 0  
				AND ((fr.lp_out IS NOT NULL and fr.lp_out  <>'') OR (fr.gp_out IS NOT NULL and fr.gp_out  <>'' ) OR (fr.FOF_out IS NOT NULL and fr.FOF_out  <>'' ) ) 
				and fr.sign_date is not NULL
				and date(fr.sign_date) <= (SELECT target_date FROM input_params)  
				) ,
        
-- 查询SPV层面认缴，实缴，分配，投资项目数据
a11 as (
-- spv的LP认缴（对齐生产：LP 名含 direct_out / 长三角二期改名；fund 置空）
SELECT
COALESCE(
    lp.f_name,
    gp.f_name,
    spv1.f_name,
    CASE WHEN fof.f_name = '长三角协同引领基金' THEN '长三角二期' ELSE fof.f_name END,
    d.f_name
) as lp,
null as fund,
spv.f_name as spv,
null as sub_fund,
null as company,
 DATE(f.sign_date) AS transactiondate,
'认缴' as transactiontype,
f.subscription_amount as amount,
0 as capital,
0 as profit,
0 as dividend,
        NULL as scene_tag
from fundraising f 
LEFT JOIN lp on lp.f_id =f.lp_out AND lp.F_DeleteMark = 0
LEFT JOIN fof_fund_management fof on fof.f_id = f.fof_out AND fof.F_DeleteMark = 0
LEFT JOIN direct_fund_management d on d.f_id = f.direct_out AND d.F_DeleteMark = 0
LEFT JOIN spv_management spv on spv.f_id =f.spv_in AND spv.F_DeleteMark = 0
LEFT JOIN gp on gp.f_id = f.gp_out AND gp.F_DeleteMark = 0
LEFT JOIN spv_management spv1 on spv1.f_id =f.spv_out AND spv1.F_DeleteMark = 0
where f.spv_in is not null and f.F_DeleteMark = 0 and DATE(f.sign_date) <= (SELECT target_date FROM input_params)

union all 
-- spv的LPA现金流（对齐生产：日期过滤用 transaction_date）
SELECT
				COALESCE(
            lp.f_name,
            gp.f_name,
            spv1.f_name,
            CASE WHEN fof.f_name = '长三角协同引领基金' THEN '长三角二期' ELSE fof.f_name END,
            d.f_name
        ) as lp,
        null as fund,
        spv.f_name AS spv,
        NULL AS Sub_fund,
        null AS company,
        ftd.received_date  AS transactiondate,
        bd.F_FULLNAME AS transactiontype,
        ftd.amount AS amount,
				ftd.check_paidin as capital,
				ftd.check_paidin as profit,
        ftd.dividend as dividend,
        NULL as scene_tag
    FROM 
        fund_transaction_detail AS ftd
        LEFT JOIN fof_fund_management fof on fof.f_id = ftd.fof_out AND fof.F_DeleteMark = 0
        LEFT JOIN direct_fund_management d on d.f_id = ftd.direct_out AND d.F_DeleteMark = 0
        LEFT JOIN lp on lp.f_id =ftd.lp_out AND lp.F_DeleteMark = 0
        LEFT JOIN gp on gp.f_id =ftd.gp_out AND gp.F_DeleteMark = 0
        LEFT JOIN spv_management spv on spv.f_id = ftd.spv_in AND spv.F_DeleteMark = 0
        LEFT JOIN spv_management spv1 on spv1.f_id = ftd.spv_out AND spv1.F_DeleteMark = 0
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ftd.transaction_type 
    WHERE 
        ftd.spv_in IS NOT NULL AND ftd.F_DeleteMark = 0 
				and ftd.received_date is not null  and ftd.transaction_type in ('3bbb016827a54e0eb274dfa385276e53','c74c96010fee4a1d8dbae0b8b02f94ea','44c911b06f5b43129e1bfa681d71c7aa')
				and date(ftd.transaction_date) <= (SELECT target_date FROM input_params)
        
union all 
 --      LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,amount,capital,profit,dividend
-- 查SPV投项目情况
    SELECT
				null as lp,
        null AS fund,
        spv.f_name AS spv,
        NULL AS Sub_fund,
        ic.f_name AS company,
        ptd.transaction_date  AS transactiondate,
        bd.F_FullName AS transactiontype,
        COALESCE(ptd.transaction_amount,0) AS amount,
				COALESCE(ptd.exit_cost,0) as capital,
				COALESCE(ptd.exit_income,0) as profit,
				case when ptd.transaction_type ='6bf972719a1d45a192535599fc670823' then COALESCE(ptd.transaction_amount,0) else 0 end as dividend,
        CASE
            WHEN ptd.transaction_type IN (
                'd199612214994bd9a6f838f98670ed3e',
                '6bf972719a1d45a192535599fc670823'
            ) THEN CASE
                WHEN ipo_st.first_txn_date IS NOT NULL
                 AND DATE(ptd.transaction_date) >= DATE(ipo_st.first_txn_date) THEN '上市后'
                ELSE '上市前'
            END
            ELSE NULL
        END AS scene_tag
    FROM 
        project_transaction_detail AS ptd
        LEFT JOIN spv_management spv on spv.f_id =ptd.spv_out
        LEFT JOIN invested_company ic ON ic.f_id = ptd.receive_side AND ic.F_DeleteMark = 0 
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ptd.transaction_type 
        LEFT JOIN ipo_spv_first_txn ipo_st
            ON ipo_st.spv_id = ptd.spv_out
           AND ipo_st.company_id = ptd.receive_side 
    WHERE 
		ptd.transaction_date is not null 
    and ptd.spv_out IS NOT NULL and ptd.spv_out <>''
		AND ptd.F_DeleteMark = 0 
		and ptd.transaction_type in ('4c5ec4175d354e728f28f3fee8ad53e3','6bf972719a1d45a192535599fc670823','d199612214994bd9a6f838f98670ed3e','2dc8bb7c38324215bbf5418afd0b0c81') 
		and ptd.receive_side is not NULL and ptd.receive_side <>''
		and date(ptd.transaction_date) <= (SELECT target_date FROM input_params)  
    
    union all 
    -- 查SPV认缴项目金额
        SELECT
				null as lp,
        null AS fund,
        spv.f_name AS spv,
        NULL AS Sub_fund,
        ic.f_name AS company,
        ptd.transaction_date  AS transactiondate,
        '认缴' AS transactiontype,
        COALESCE(ptd.transaction_amount,0) AS amount,
				COALESCE(ptd.exit_cost,0) as capital,
				COALESCE(ptd.exit_income,0) as profit,
				case when ptd.transaction_type ='6bf972719a1d45a192535599fc670823' then COALESCE(ptd.transaction_amount,0) else 0 end as dividend,
        NULL as scene_tag
    FROM 
        project_transaction_detail AS ptd
        LEFT JOIN spv_management spv on spv.f_id =ptd.spv_out
        LEFT JOIN invested_company ic ON ic.f_id = ptd.receive_side AND ic.F_DeleteMark = 0 
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ptd.transaction_type 
    WHERE 
		ptd.transaction_date is not null 
    and ptd.spv_out IS NOT NULL and ptd.spv_out <>''
		AND ptd.F_DeleteMark = 0 
		and ptd.transaction_type = '4c5ec4175d354e728f28f3fee8ad53e3'
		and ptd.receive_side is not NULL and ptd.receive_side <>''
		and date(ptd.transaction_date) <= (SELECT target_date FROM input_params)

    union all
    -- spv的未实现价值（对齐生产：project_valuation 按 spv+company 取最新一笔）
    SELECT
        null as lp,
        null AS fund,
        spv.f_name AS spv,
        NULL AS Sub_fund,
        ic.f_name AS company,
        (SELECT target_date FROM input_params) AS transactiondate,
        '未实现价值' AS transactiontype,
        COALESCE(pv.fairvaluebase, 0) AS amount,
        0 as capital,
        0 as profit,
        0 as dividend,
        NULL as scene_tag
    FROM (
        SELECT
            spv_id,
            company_id,
            fairvaluebase,
            ROW_NUMBER() OVER (
                PARTITION BY spv_id, company_id
                ORDER BY valuation_date DESC, fairvaluebase DESC
            ) AS rn
        FROM project_valuation
        WHERE spv_id IS NOT NULL AND spv_id <> ''
          AND F_DeleteMark = 0
          AND company_id IS NOT NULL AND company_id <> ''
          AND date(valuation_date) <= (SELECT target_date FROM input_params)
    ) pv
    LEFT JOIN spv_management spv ON spv.f_id = pv.spv_id AND spv.F_DeleteMark = 0
    LEFT JOIN invested_company ic ON ic.f_id = pv.company_id AND ic.F_DeleteMark = 0
    WHERE pv.rn = 1
),
-- 查子基金投资项目数据
a12 as (
    SELECT
				null as lp,
        null AS fund,
        NULL AS spv,
        sf.f_name AS Sub_fund,
        ic.f_name AS company,
        ptd.transaction_date  AS transactiondate,
        bd.F_FullName AS transactiontype,
        COALESCE(ptd.transaction_amount,0) AS amount,
				COALESCE(ptd.exit_cost,0) as capital,
				COALESCE(ptd.exit_income,0) as profit,
				case when ptd.transaction_type ='6bf972719a1d45a192535599fc670823' then COALESCE(ptd.transaction_amount,0) else 0 end as dividend,
        CASE
            WHEN ptd.transaction_type IN (
                'd199612214994bd9a6f838f98670ed3e',
                '6bf972719a1d45a192535599fc670823'
            ) THEN CASE
                WHEN ipo_st.first_txn_date IS NOT NULL
                 AND DATE(ptd.transaction_date) >= DATE(ipo_st.first_txn_date) THEN '上市后'
                ELSE '上市前'
            END
            ELSE NULL
        END AS scene_tag
    FROM 
        project_transaction_detail AS ptd
        LEFT JOIN sub_fund_management sf on sf.f_id =ptd.sub_fund_out
        LEFT JOIN invested_company ic ON ic.f_id = ptd.receive_side AND ic.F_DeleteMark = 0 
        LEFT JOIN dsai.base_dictionarydata bd ON bd.f_id = ptd.transaction_type 
        LEFT JOIN ipo_sf_first_txn ipo_st
            ON ipo_st.sub_fund_id = ptd.sub_fund_out
           AND ipo_st.company_id = ptd.receive_side 
    WHERE 
		ptd.transaction_date is not null 
    and ptd.sub_fund_out IS NOT NULL and ptd.sub_fund_out <>''
		AND ptd.F_DeleteMark = 0 
		and ptd.transaction_type in ('4c5ec4175d354e728f28f3fee8ad53e3','6bf972719a1d45a192535599fc670823','d199612214994bd9a6f838f98670ed3e','2dc8bb7c38324215bbf5418afd0b0c81') 
		and ptd.receive_side is not NULL and ptd.receive_side <>''
		and date(ptd.transaction_date) <= (SELECT target_date FROM input_params)  


)   
-- 从 a2、a3、a4、a52、a6、a7、a8、a9、a10表中选择相关信息
SELECT  
		(SELECT target_date from input_params) as b_date,
		(SELECT current_version from current_version) as version, 
    lp,
    case when fund = '长三角协同引领基金' then '长三角二期' else fund END as fund,
    spv,
    sub_fund,
		bd.f_companyname as sub_fund_name,
    company,
		bd1.f_companyname as company_name,
    transactiontype as transaction_type,
    DATE(transactiondate) AS transaction_date,
    COALESCE(amount,0) as transaction_amount,
		capital as capital,
		profit as profit,
		dividend as dividend,
        scene_tag
FROM 
    (
        -- 明确指定 a2 表的列
        SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
        FROM a2
        UNION ALL
        -- 明确指定 a3_new 表的列
        SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
        FROM a3_new
        UNION ALL
        -- 明确指定 a4 表的列
        SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
        FROM a4
        UNION ALL
        -- 明确指定 a52 表的列
        SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
        FROM a52
        UNION ALL
        -- 明确指定 a6 表的列
        SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
        FROM a6_new
        UNION ALL
        -- 明确指定 a7 表的列
        SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
        FROM a7
        UNION ALL
        -- 明确指定 a8 表的列
        SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
        FROM a8
        UNION ALL
        -- 明确指定 a9 表的列
        SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
        FROM a9
        UNION ALL
        -- 明确指定 a10 表的列
        SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
        FROM a10
         UNION ALL
        -- 明确指定 a11 表的列
        SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
        FROM a11 
         UNION ALL
         SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
        FROM a12 
        UNION ALL
        -- 新增部分：复制基金名称为国方一期和国方二期的数据，并将基金名称改为国方一期产品
        SELECT 
            lp,
            '国方一期产品' AS fund,
            spv,
            sub_fund,
            company,
						transactiontype,
						transactiondate,
						COALESCE(amount,0) as amount,
						capital as capital,
						profit as profit,
						dividend as dividend,
            scene_tag as scene_tag
        FROM 
            (
                -- 明确指定 a2 表的列
                SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
                FROM a2
                UNION ALL
                -- 明确指定 a3 表的列
                SELECT 
             LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
              FROM a3_new
                UNION ALL
                -- 明确指定 a4 表的列
                SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
                FROM a4
                UNION ALL
                -- 明确指定 a52 表的列
                SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
                FROM a52
                UNION ALL
                -- 明确指定 a6 表的列
                SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
                FROM a6_new
                UNION ALL
                -- 明确指定 a7 表的列
                SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
                FROM a7
                UNION ALL
                -- 明确指定 a8 表的列
                SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
                FROM a8
                UNION ALL
                -- 明确指定 a9 表的列
                SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
                FROM a9
                UNION ALL
                -- 明确指定 a10 表的列
                SELECT 
            LP,fund,SPV,Sub_fund,company,transactiontype,transactiondate,COALESCE(amount,0) as amount,capital,profit,dividend,scene_tag
                FROM a10
            ) sub_combined
        WHERE fund IN ('国方一期', '国方二期')
    ) combined
				LEFT JOIN sub_fund_management sf on sf.f_name = combined.sub_fund and sf.F_DeleteMark = 0
				LEFT JOIN invested_company ic on ic.f_name = combined.company and ic.F_DeleteMark = 0
				LEFT JOIN dsai.sync_general_company bd on bd.f_id = sf.abbreviation 
				LEFT JOIN dsai.sync_general_company bd1 on bd1.f_id = ic.company_name
	ORDER BY 
    fund ASC,
    lp IS NULL,
    lp,
		transaction_date
