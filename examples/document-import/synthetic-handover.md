| id | name | type | ip | mac | model | location | url | quantity | groupId |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 001 | Handover Switch | switch | 192.0.2.10 | 02:00:00:00:00:10 | Synthetic-SW | Test rack A | https://switch.example.invalid | 1 | lab |
| 002 | Handover Camera | camera | 192.0.2.20 | 02:00:00:00:00:20 | Synthetic-CAM | Test rack B | https://camera.example.invalid | 5 | lab |

| id | from | to | kind | fromPort | toPort | vlan | speed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| link-01 | 001 | 002 | wired | 01 | LAN1 | 20 | 1 Gbps |

| id | name | kind | color | collapsed |
| --- | --- | --- | --- | --- |
| lab | Synthetic Lab | site | #18a674 | false |
