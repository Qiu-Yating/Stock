import urllib.request,re,time
UA={"User-Agent":"Mozilla/5.0"}
def g(u):
    try:
        with urllib.request.urlopen(urllib.request.Request(u,headers=UA),timeout=40) as r:return r.status,r.geturl(),r.read()
    except Exception as e:return getattr(e,'code',None),str(e)[:80],b''
for u in ["https://www.twse.com.tw/exchangeReport/FMTQIK?response=json&date=20261201","https://openapi.twse.com.tw/v1/exchangeReport/FMTQIK",
 "https://mopsov.twse.com.tw/nas/t21/sii/t21sc03_115_11_0.html","https://mopsov.twse.com.tw/nas/t21/sii/t21sc03_115_11_1.html","https://mopsov.twse.com.tw/nas/t21/otc/t21sc03_115_11_0.html","https://mopsov.twse.com.tw/nas/t21/sii/t21sc03_115_11.csv","https://mops.twse.com.tw/nas/t21/sii/t21sc03_115_11_0.html","https://mopsov.twse.com.tw/nas/t21/sii/t21sc03_110_1_0.html"]:
    s,f,b=g(u);t=b.decode('utf-8','ignore') if u.find('nas')<0 or 'csv' in u else b.decode('cp950','ignore')
    i=t.find('2330');print("Q",s,len(b),u,f if s!=200 else '');print("Q  ",re.sub(r'\s+',' ',t[i-100:i+420] if i>0 else t[:500]))
    time.sleep(3)
