import h,time
def sv(P,tag,s): h.save('',f'{P}_{tag}',s)
# 69x10: esc ignored in editor, other keys ignored, ctrl+c
n='tx69'; P='many-long_69x10'
h.start(n,69,10,'many-long')
s,i=h.goto_option(n,'▶ 6.'); s=h.paste(n,h.LONG); ref=s
m=h.keys(n,'alt+shift+/',settle=1.0); print('minimized:', 'waiting' in m)
e=h.keys(n,'esc',settle=1.0); sv(P,'minimized_esc_ignored',e); print('esc ignored:',e==m)
x=h.keys(n,'x','a','down','tab','shift+down',settle=1.0); print('other keys ignored:', x==m)
r=h.keys(n,'alt+shift+/',settle=1.0); print('restored equals pre-minimize:', r==ref)
m2=h.keys(n,'alt+shift+/',settle=1.0)
c=h.keys(n,'ctrl+c',settle=1.0); sv(P,'minimized_ctrl_c',c); print('ctrl+c restores form:', '[ – ]' in c); print(c)
h.kill(n)
# notes + settings at 69x10 and 46x18
for cols,rows in ((69,10),(46,18)):
    n=f'tn{cols}'; P=f'many-long_{cols}x{rows}'
    h.start(n,cols,rows,'many-long')
    if cols==69:
        s=h.keys(n,'n'); sv(P,'note_open',s)
        s=h.paste(n,h.LONG); sv(P,'note_long_input',s)
        s=h.keys(n,'esc')
    s=h.raw(n,'?'); sv(P,'settings_open',s); print('=== settings',P); print(s)
    allc=[s]; prev=s; same=0
    for i in range(40):
        s=h.keys(n,'down',settle=0.4); allc.append(s)
        open(f'{h.OUT}/_walk_{P}_settings_s{i:02d}.txt','w').write(s)
    txt='\n'.join(allc)
    print(P,'minimize row seen:', 'Minimize / restore' in txt, 'ellipsis', txt.count('…'))
    k=[l for l in txt.split('\n') if 'Minimize' in l][:1]; print(k)
    h.kill(n)
# 109x28 answered
n='ta109'; P='many-long_109x28'
h.start(n,109,28,'many-long')
s=h.keys(n,'enter',settle=1.0); s=h.keys(n,'enter',settle=1.0)
m=h.keys(n,'alt+shift+/',settle=1.0); sv(P,'minimized_answered',m); print('\n'.join(m.split('\n')[-9:]))
h.kill(n)
# 48x22 notice margin / dirty dismiss
n='tm48'; P='many-long_48x22'
h.start(n,48,22,'many-long')
s,i=h.goto_option(n,'▶ 6.'); s=h.paste(n,h.LONG)
c=h.keys(n,'ctrl+c',settle=1.0); sv(P,'dirty_dismiss_editor',c); print('=== dirty in editor'); print(c)
c=h.keys(n,'esc',settle=1.0); print('--- esc'); print(c)
c=h.keys(n,'ctrl+c',settle=1.0); sv(P,'dirty_dismiss',c); print('=== dirty after esc'); print(c)
h.kill(n)
