import json,urllib.request,time
for y,m in [(2025,12)]+[(2026,i) for i in range(1,13)]:
    for k in range(3):
        try:
            j=json.load(urllib.request.urlopen(urllib.request.Request(f"https://www.twse.com.tw/indicesReport/MI_5MINS_HIST?response=json&date={y}{m:02d}01",headers={"User-Agent":"Mozilla/5.0"}),timeout=40));break
        except Exception as e:print("Q ERR",e);time.sleep(10);j={}
    for r in j.get("data",[]):print("Q",*[x.replace(",","") for x in r])
    time.sleep(3)
