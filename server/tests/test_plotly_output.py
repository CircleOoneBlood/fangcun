import pytest
from fangcun_server.kernels import KernelPool
from fangcun_server.storage import WorkspaceStore


@pytest.mark.asyncio
async def test_plotly_mime_survives_real_kernel_and_disk_cache(tmp_path):
    store=WorkspaceStore(tmp_path/'registry',tmp_path)
    ws=store.create('plotly-qa')
    note={'id':'plotly-note','title':'plotly','pages':[{'id':'page','title':'plot','blocks':[]}]}
    ws=store.save(ws['id'],ws['revision'],{**ws,'notes':[note]})
    events=[]
    async def emit(kind,payload):events.append((kind,payload))
    pool=KernelPool(store,emit)
    try:
        code="from IPython.display import display\ndisplay({'application/vnd.plotly.v1+json':{'data':[{'type':'scatter3d','x':[0,1],'y':[0,1],'z':[1,2]}],'layout':{'height':520}},'text/plain':'3D plot'},raw=True)"
        result=await pool.run(ws['id'],note['id'],'plotly-block',code)
        assert result['status']=='done' and not result.get('error')
        bundle=result['outputs'][0]['data']['application/vnd.plotly.v1+json']
        assert bundle['data'][0]['z']==[1,2]
        assert pool.outputs(ws['id'],note['id'])['plotly-block']['outputs']==result['outputs']
        assert events[-1][1]['result']['outputs']==result['outputs']
    finally:
        await pool.close()
