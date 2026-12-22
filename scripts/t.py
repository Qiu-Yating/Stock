import sys,re;sys.path.insert(0,'scripts')
import fetch_futures as f
for mc in "10":
    t=f.post("futDailyMarketReport",{"queryType":"2","marketCode":mc,"MarketCode":mc,"commodity_id":"TX","queryDate":"2026/12/22","commodity_idt":"TX","dateaddcnt":"","commodity_id2":"","commodity_id2t":"","commodity_id2t2":""}).decode('utf-8','ignore')
    print("Q",mc,len(t),'2026/12/22' in t,re.findall(r'日期[^<]{0,30}',t)[:3])
    for th in re.findall(r"<tr[^>]*>(.*?)</tr>",t,re.S)[:14]:
        print("Q  ",[re.sub(r"<[^>]+>|\s","",x) for x in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>",th,re.S)][:16])
