import sys, h
cols,rows=int(sys.argv[1]),int(sys.argv[2]); n=f'tp{cols}x{rows}'; P=f'many-long_{cols}x{rows}'
def sv(tag,s): h.save('',f'{P}_{tag}',s); print(f'=== {tag}'); print(s)
log=[]
s=h.start(n,cols,rows); s=h.read(n); sv('initial',s)
# up_from_option1
s=h.read(n); k=0
while 'Which migration' in s and k<20:
    s=h.keys(n,'down',settle=0.4); k+=1
    h.wsave(P,f'upfrom_down{k}',s)
log.append(f'up_from_option1: {k} Down until prompt top left view')
print('focus after downs:', [l for l in s.split('\n') if '▶' in l])
u=0
while 'Which migration' not in s and u<20:
    s=h.keys(n,'up',settle=0.4); u+=1
    h.wsave(P,f'upfrom_up{u}',s)
log.append(f'up_from_option1: {u} Up until prompt top back')
sv('up_from_option1',s)
s,i=h.goto_option(n,'▶ 6.'); log.append(f'goto option 6: {i} more Downs')
s=h.paste(n,h.LONG); sv('custom_long_input',s); ref=s
# minimize by key from editor
k1=h.keys(n,'alt+shift+/',settle=1.0); sv('minimized_key',k1)
r1=h.keys(n,'enter',settle=1.0); sv('restored_enter',r1); print('restored==before:', r1==ref)
# click on [ – ]
pos=h.find(r1,'[ – ]'); print('btn pos',pos)
if pos:
    m=h.click(n,pos[1]+2,pos[0]); time_=1.0
    import time; time.sleep(0.8); m=h.read(n); sv('minimized_click',m)
    bar=h.find(m,'waiting'); print('bar pos',bar)
    if bar:
        h.click(n,3,bar[0]); time.sleep(0.8); c=h.read(n); sv('restored_click',c); print('restored_click==before:', c==ref)
open(f'{h.OUT}/_walk_{P}_log.txt','w').write('\n'.join(log))
print(log)
# preview tab
s=h.keys(n,'esc')
for i in range(5): s=h.keys(n,'tab')
sv('preview_tab',s)
h.kill(n)
