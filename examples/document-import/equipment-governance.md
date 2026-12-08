# 設備治理合成範例

僅為假資料。選「Excel / 來源文件」，對照 name/type/quantity，再明確對照七個治理欄。此來源沒有歷史；歷史只在後續本機確認變更或合法完整 JSON 還原時出現。

| name | type | quantity | recordKind | lifecycleStatus | assetNumber | serialNumber | custodianName | custodianUnit | purpose |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 合成交換器 | switch | 1 | individual | inUse | 001 | SYN-0001 | 合成工程師 | 測試單位 | 離線交接演練 |
| 合成終端集合 | client | 5 | aggregate | spare | | | 合成工程師 | 測試單位 | 五台同類合成設備 |
| 合成無線名稱 | ssid | 1 | nonPhysical | unknown | | | | | 非實體示例 |

確認後編輯保管資料，或修改生命週期並填寫理由，再下載完整 JSON v2。於獨立瀏覽器 context 新建還原後核對治理與事件，繼續編輯並重新整理。CSV 不包含治理與歷史，不能用作本例完整備份。
