// Public reader. Only authenticated contents from the encrypted book are rendered.
;(() => {
  const invitation = document.getElementById('invitation')
  const button = invitation.querySelector('button')
  const locationOfBook = document.currentScript.dataset.book
  const bookBytes = Number(document.currentScript.dataset.bytes)
  const progress = invitation.querySelector('progress')
  const fragment = location.hash.slice(1)
  const decoder = new TextDecoder()
  button.onclick = () => location.reload()
  window.addEventListener('hashchange', () => location.reload())

  function message(title, line, retry=false) {
    invitation.querySelector('h1').textContent = title
    invitation.querySelector('p').textContent = line
    invitation.classList.remove('busy')
    button.hidden = !retry
  }

  // Renew the deadline on every chunk so a slow but active connection can finish.
  async function download(url, size, update) {
    const controller = new AbortController()
    let timer
    function arm() {
      clearTimeout(timer)
      timer = setTimeout(() => controller.abort(), 22000)
    }
    arm()
    try {
      const response = await fetch(url, {credentials:'omit',referrerPolicy:'no-referrer',cache:'no-cache',signal:controller.signal})
      if(!response.ok)throw Error('Unavailable')
      size = size || Number(response.headers.get('content-length'))
      if(!size || !response.body?.getReader) {
        const packet = new Uint8Array(await response.arrayBuffer())
        if(size && packet.length!==size)throw Error('Incomplete file')
        return packet
      }
      const reader = response.body.getReader()
      const packet = new Uint8Array(size)
      let at = 0
      for(;;) {
        const {done,value} = await reader.read()
        if(done)break
        arm()
        packet.set(value,at)
        at += value.length
        update(at / size)
      }
      if(at!==size)throw Error('Incomplete file')
      return packet
    } finally {clearTimeout(timer)}
  }

  // Tracks have separate URLs. Share pending work, retain only successful results,
  // and keep the rest of the decrypted book out of this closure.
  function mediaReader(key,descriptors,assets) {
    const media = new Map(descriptors.map(item=>[item[0],item]))
    const pending = new Map()
    // Older stories embed their audio and may call with a rewritten blob URL.
    const ready = new Map()
    for(const [name,url] of assets)if(/\.(mp3|m4a)$/.test(name)){
      ready.set(name,url)
      ready.set(url,url)
    }
    const notify = (listener,value) => {try {listener(value)} catch {}}
    async function load(item,job) {
      const [name,file,release,type,length] = item
      const packet = await download(file+'?v='+encodeURIComponent(release),length+28,fraction=>{
        job.fraction = fraction
        for(const listener of job.listeners)notify(listener,fraction)
      })
      const additionalData = new TextEncoder().encode(JSON.stringify(item))
      const bytes = await crypto.subtle.decrypt({name:'AES-GCM',iv:packet.subarray(0,12),additionalData},key,packet.subarray(12))
      const url = URL.createObjectURL(new Blob([bytes],{type}))
      ready.set(name,url)
      if(job.fraction!==1)for(const listener of job.listeners)notify(listener,1)
      return url
    }
    return async function(path,onProgress) {
      const cached = ready.get(path)
      if(cached) {
        if(onProgress)notify(onProgress,1)
        return cached
      }
      const item = media.get(path)
      if(!item)throw Error('Media unavailable')
      let job = pending.get(path)
      if(!job) {
        job = {fraction:0,listeners:new Set()}
        pending.set(path,job)
        job.promise = load(item,job).finally(()=>pending.delete(path))
      }
      if(typeof onProgress==='function') {
        job.listeners.add(onProgress)
        notify(onProgress,job.fraction)
      }
      return job.promise
    }
  }

  async function reveal() {
    const scene = document.querySelector('#cover .scene')
    const url = scene && getComputedStyle(scene).backgroundImage.match(/blob:[^"')]+/)?.[0]
    const art = new Image()
    if(url)art.src = url
    await Promise.race([
      Promise.allSettled([document.fonts?.ready,url && art.decode?.()]),
      new Promise(resolve=>setTimeout(resolve,2200))
    ])
    if(invitation.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await invitation.animate([{opacity:1},{opacity:0}],{duration:330,fill:'forwards'}).finished.catch(()=>{})
    }
    invitation.remove()
    document.getElementById('wrap').remove()
    document.querySelector('main').inert = false
  }

  async function open() {
    if (!/^[A-Za-z0-9_-]{43}$/.test(fragment)) return
    if (!window.crypto?.subtle) {
      message('Open in your browser', 'Please use the full HTTPS link in Safari or Chrome.')
      return
    }
    message('Opening your letter…','Unfolding the pages for you.')
    invitation.classList.add('busy')
    if(progress)progress.value = 0
    const decoded = atob(fragment.replace(/-/g,'+').replace(/_/g,'/')+'=')
    if (btoa(decoded).slice(0,-1).replace(/\+/g,'-').replace(/\//g,'_') !== fragment) {
      message('A private letter','Open the complete invitation link or scan the original QR code.')
      return
    }
    const key = await crypto.subtle.importKey('raw',Uint8Array.from(decoded,c=>c.charCodeAt(0)),'AES-GCM',false,['decrypt'])
    const packet = await download(locationOfBook,bookBytes,fraction=>{
      if(progress)progress.value = fraction
    })
    if(progress)progress.value = 1
    let clear
    try {
      clear = await crypto.subtle.decrypt({name:'AES-GCM',iv:packet.subarray(0,12)},key,packet.subarray(12))
    } catch {
      message('This link didn’t open','Try the full invitation link or scan the original QR code again.',true)
      return
    }
    const size = new DataView(clear).getUint32(0)
    const book = JSON.parse(decoder.decode(new Uint8Array(clear,4,size)))
    let offset = size+4
    const assets = new Map()
    for (const [name,type,length] of book.files) {
      const file = new Blob([new Uint8Array(clear,offset,length)],{type})
      assets.set(name,URL.createObjectURL(file))
      offset += length
    }
    window.bundleAssets = assets
    window.invitationMedia = mediaReader(key,book.media || [],assets)
    const link = text => text.replace(/assets\/[\w.-]+\.[\w]+/g,path=>assets.get(path) || path)
    const template = document.createElement('template')
    template.innerHTML = link(book.body)
    const sheet = document.createElement('style')
    sheet.textContent = link(book.css)
    const script = document.createElement('script')
    script.src = URL.createObjectURL(new Blob([link(book.js)],{type:'text/javascript'}))
    script.onload = () => {
      URL.revokeObjectURL(script.src)
      reveal().catch(failed)
    }
    function failed() {
      URL.revokeObjectURL(script.src)
      document.body.replaceChildren(invitation)
      sheet.remove()
      message('Please try again','Open the invitation in Safari or Chrome.',true)
    }
    script.onerror = failed
    document.title = book.title
    document.querySelector('link[rel="icon"]').href = assets.get(book.icon)
    template.content.querySelector('main').inert = true
    document.head.append(sheet)
    document.body.replaceChildren(invitation,template.content,script)
  }
  open().catch(()=>message('Let’s try that again','Check your connection and open the invitation again.',true))
})()
