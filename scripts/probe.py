import urllib.request,urllib.parse,time
for a,b in [("2026/10/01","2026/10/31"),("2026/11/01","2026/11/30"),("2026/12/01","2026/12/22")]:
    d=urllib.parse.urlencode({"down_type":"1","commodity_id":"TX","queryStartDate":a,"queryEndDate":b}).encode()
    try:
        t=urllib.request.urlopen(urllib.request.Request("https://www.taifex.com.tw/cht/3/futDataDown",data=d,headers={"User-Agent":"Mozilla/5.0"}),timeout=60).read().decode("cp950","ignore")
        print("Q HEAD",t[:200].split("\n")[0])
        for l in t.split("\n")[1:]:
            p=[x.strip() for x in l.split(",")]
            if len(p)>17 and len(p[2])==6 and p[9].isdigit() and int(p[9])>3000:print("Q",*p[:10],p[17])
    except Exception as e:print("Q ERR",e)
    time.sleep(3)
