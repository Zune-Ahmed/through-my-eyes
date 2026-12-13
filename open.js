// Public reader. Only authenticated contents from the encrypted book are rendered.
;(() => {
  const invitation = document.getElementById('invitation')
  const button = invitation.querySelector('button')
  const locationOfBook = document.currentScript.dataset.book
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

  async function open() {
    if (!/^[A-Za-z0-9_-]{43}$/.test(fragment)) return
    if (!window.crypto?.subtle) {
      message('Open in your browser', 'Please use the full HTTPS link in Safari or Chrome.')
      return
    }
    message('Opening your letter…','Just a moment.')
    invitation.classList.add('busy')
    const decoded = atob(fragment.replace(/-/g,'+').replace(/_/g,'/')+'=')
    if (btoa(decoded).slice(0,-1).replace(/\+/g,'-').replace(/\//g,'_') !== fragment) {
      message('A private letter','Open the complete invitation link or scan the original QR code.')
      return
    }
    const key = await crypto.subtle.importKey('raw',Uint8Array.from(decoded,c=>c.charCodeAt(0)),'AES-GCM',false,['decrypt'])
    const response = await fetch(locationOfBook,{credentials:'omit',referrerPolicy:'no-referrer'})
    if(!response.ok)throw Error('Unavailable')
    const packet = new Uint8Array(await response.arrayBuffer())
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
    const link = text => text.replace(/assets\/[\w.-]+\.[\w]+/g,path=>assets.get(path) || path)
    const template = document.createElement('template')
    template.innerHTML = link(book.body)
    const sheet = document.createElement('style')
    sheet.textContent = link(book.css)
    const script = document.createElement('script')
    script.src = URL.createObjectURL(new Blob([link(book.js)],{type:'text/javascript'}))
    script.onload = () => URL.revokeObjectURL(script.src)
    script.onerror = () => {
      document.body.replaceChildren(invitation)
      sheet.remove()
      document.head.append(wrap)
      message('Please try again','Open the invitation in Safari or Chrome.',true)
    }
    const wrap = document.getElementById('wrap')
    document.title = book.title
    document.querySelector('link[rel="icon"]').href = assets.get(book.icon)
    wrap.replaceWith(sheet)
    document.body.replaceChildren(template.content,script)
  }
  open().catch(()=>message('Let’s try that again','Check your connection and open the invitation again.',true))
})()
