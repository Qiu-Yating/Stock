import urllib.request,re,time
def g(u):
    try:
        with urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"Mozilla/5.0"}),timeout=40) as r:return r.status,r.read().decode('utf-8','ignore')
    except Exception as e:return str(e)[:90],''
s,t=g("https://ic.tpex.org.tw/index.php");print("Q idx",s,len(t))
L=sorted(set(re.findall(r'introduce\.php\?ic=(\w+)',t)));print("Q ics",len(L),L)
print("Q names",re.findall(r'introduce\.php\?ic=(\w+)[^>]*>\s*([^<]{2,30})',t)[:80])
for u in ["https://ic.tpex.org.tw/introduce.php?ic=D000"]+[f"https://ic.tpex.org.tw/introduce.php?ic={x}" for x in L[:1]]:
    s,t=g(u);print("Q pg",u,s,len(t),'codes',len(set(re.findall(r'stk_code=(\w{4})',t))))
    i=t.find('stk_code=')
    print("Q raw",re.sub(r'\s+',' ',t[max(0,i-1500):i+900]));time.sleep(2)
