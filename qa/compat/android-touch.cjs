'use strict';
(async () => {
  const tabs = await (await fetch('http://127.0.0.1:9222/json/list')).json();
  const tab = tabs.find(tab => tab.url.includes('127.0.0.1:8765/?nativeSave=1'));
  if (!tab) throw Error('Chrome QA tab not found');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen=ok; ws.onerror=fail; });
  const waits=new Map();
  let next=0;
  ws.onmessage=event=>{const data=JSON.parse(event.data); if(waits.has(data.id)){const resolve=waits.get(data.id); waits.delete(data.id); resolve(data);}};
  async function send(method,params={}) {
    const id=++next;
    const result=new Promise(resolve=>waits.set(id,resolve));
    ws.send(JSON.stringify({id, method,params}));
    const message=await result;
    if(message.error) throw Error(JSON.stringify(message.error));
    return message.result;
  }
  try {
    await send('Page.bringToFront');
    const probe=await send('Runtime.evaluate',{expression:`(async () => {
      const link=document.querySelector('#preview-download');
      link.scrollIntoView({block:'center',inline:'center'});
      await new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const rect=link.getBoundingClientRect();
      const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
      return {x,y,target:document.elementFromPoint(x,y)?.closest('a')?.id,visible:document.visibilityState};
    })()`,awaitPromise:true,returnByValue:true});
    const p=probe.result.value;
    console.log('Android Chrome download control',p);
    if(p.target!=='preview-download'||p.visible!=='visible')throw Error('Preview link is not visible for touch');
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:p.x,y:p.y}]});
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  } finally { ws.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
