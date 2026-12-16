import sys,h,re,os
cols,rows=int(sys.argv[1]),int(sys.argv[2])
n=f'tc{cols}x{rows}'; P=f'many-long_{cols}x{rows}'
formpart=h.formpart
def clean(s): return ' '.join(re.sub(r'[┃│]\s*$','',l.rstrip()).strip() for l in s.split('\n'))
toks=h.LONG.split()
def missing(caps):
    t=' '.join(clean(formpart(c)) for c in caps).split()
    ts=set(t); return [w for w in toks if w not in ts]
h.start(n,cols,rows,'many-long')
s,i=h.goto_option(n,'▶ 6.')
s=h.paste(n,h.LONG); caps=[s]
os.makedirs(h.OUT+'/walk',exist_ok=True)
k=0
while 'We should do dual-write' not in clean(formpart(s)) and k<60:
    s=h.keys(n,'up',settle=0.35); k+=1; caps.append(s)
    open(f'{h.OUT}/walk/{P}_custom_up{k:02d}.txt','w').write(s)
print(P,'editor: ups to first line',k,'missing tokens',missing(caps))
# cursor visible in the pasted state? find cursor-line marker not possible in text; record only
# Esc then to review
s=h.keys(n,'esc',settle=0.5)
for i in range(6): s=h.keys(n,'tab',settle=0.5)
rc=[s]; prev=s; same=0
open(f'{h.OUT}/walk/{P}_review_s00.txt','w').write(s)
for i in range(1,80):
    s=h.keys(n,'down',settle=0.45)
    if s==prev:
        same+=1
        if same>=6: break
    else: same=0
    rc.append(s); open(f'{h.OUT}/walk/{P}_review_s{i:02d}.txt','w').write(s); prev=s
print(P,'review: captures',len(rc),'missing answer tokens',missing(rc))
txt=' '.join(clean(formpart(c)) for c in rc)
print('(review walked with plain Down only)');print('review has Submit/Elaborate/Cancel:', all(w in txt for w in ('Submit','Elaborate','Cancel')), 'hint row:', 'Shift+Tab back' in txt)
h.kill(n)
