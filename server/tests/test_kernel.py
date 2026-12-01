import asyncio
import pytest
from fangcun_server.kernels import KernelPool
from fangcun_server.storage import WorkspaceStore

@pytest.mark.asyncio
async def test_persistent_isolated_kernel_images_interrupt_restart(tmp_path):
    store=WorkspaceStore(tmp_path/'workspaces',tmp_path)
    ws=store.create('内核测试')
    def note(id):return {'id':id,'title':id,'pages':[{'id':'p','title':'页','blocks':[]}]}
    ws=store.save(ws['id'],ws['revision'],{**ws,'notes':[note('a'),note('b')]})
    events=[]
    async def emit(kind,payload):events.append((kind,payload))
    pool=KernelPool(store,emit)
    try:
        assert (await pool.variables(ws['id'],'a'))['status']=='inactive'
        first=await pool.run(ws['id'],'a','code1','value = 41\nprint("ready")')
        assert first['stdout']=='ready\n',first
        second=await pool.run(ws['id'],'a','code2','print(value + 1)')
        assert second['stdout']=='42\n',second
        inspected=await pool.variables(ws['id'],'a')
        assert inspected['variables']==[{'name':'value','type':'int','value':'41'}]
        assert (await pool.variables(ws['id'],'b'))['variables']==[]
        ws=store.relocate(ws['id'],'移动后的工作区')
        after_move=await pool.run(ws['id'],'a','after-move','print(value)\nimport os\nprint(os.getcwd())')
        assert after_move['stdout'].splitlines()==['41',str(store.note_dir(ws['id'],'a'))]
        isolated=await pool.run(ws['id'],'b','code3','print("value" in globals())')
        assert isolated['stdout']=='False\n'
        plot=await pool.run(ws['id'],'a','plot','import matplotlib.pyplot as plt\nplt.plot([0,1],[0,1])\nplt.show()')
        assert any('image/png' in o.get('resources',{}) for o in plot['outputs']),plot
        assert list((store.note_dir(ws['id'],'a')/'.cache').glob('*.png'))
        running=asyncio.create_task(pool.run(ws['id'],'a','sleep','import time\nprint("started", flush=True)\ntime.sleep(30)'))
        for _ in range(100):
            if any(e[1]['blockId']=='sleep' and 'started' in e[1]['result'].get('stdout','') for e in events):break
            await asyncio.sleep(.05)
        assert (await pool.variables(ws['id'],'a'))['status']=='busy'
        await pool.interrupt(ws['id'],'a')
        interrupted=await asyncio.wait_for(running,10)
        assert 'KeyboardInterrupt' in interrupted['stderr'],interrupted
        await pool.restart(ws['id'],'a')
        clean=await pool.run(ws['id'],'a','code4','print("value" in globals())')
        assert clean['stdout']=='False\n'
        assert (await pool.variables(ws['id'],'a'))['variables']==[]
        assert pool.outputs(ws['id'],'a')['code2']['stdout']=='42\n'
    finally:
        await pool.close()
