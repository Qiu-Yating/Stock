import urllib.request,re
t=urllib.request.urlopen(urllib.request.Request("https://ic.tpex.org.tw/introduce.php?ic=D000",headers={"User-Agent":"Mozilla/5.0"}),timeout=40).read().decode('utf-8','ignore')
b=re.sub(r'\s+',' ',t[t.find('<div class="main-panel">'):])
for k in ('>IP','晶圓製造','2330','stk_code=3443'):
    for m in list(re.finditer(re.escape(k),b))[:3]:print("Q",k,m.start(),b[max(0,m.start()-500):m.start()+350],"\nQ")
print("Q ids",sorted(set(re.findall(r'id="([\w-]+)"',b)))[:120])
