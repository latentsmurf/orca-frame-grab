"""Optional offline visual check. Use a separate headless Chromium and synthetic host data."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DEST = Path(os.environ.get("FRAME_GRAB_PREVIEWS", ROOT / ".orca" / "previews"))

HOST = r"""
const fake = () => {
  const canvas = document.createElement('canvas')
  canvas.width = 160
  canvas.height = 90
  const ctx = canvas.getContext('2d')
  const bars = ['#dedede','#cccc40','#55bdbc','#5ab54a','#c250af','#bf4737','#4359bd']
  bars.forEach((c,i)=>{ctx.fillStyle=c;ctx.fillRect(i*23,0,23,70)})
  ctx.fillStyle='#333'
  ctx.fillRect(0,70,160,20)
  return canvas.toDataURL('image/jpeg').split(',')[1]
}
const thumbs = fake()
const reply = {
  init: {
    prefs: {mode:'image',roots:['Videos'],output:''},
    pictures:'Pictures\\Frame Grabs', ffmpeg:true,ffprobe:true,
    screens:[{ id:'DISPLAY1',width:2560,height:1440,primary:true }]
  },
  hotkey:{ windows:true,enabled:true,requested:true,region:'',monitor:'',
    registered:{region:'Alt+Shift+G',monitor:'Alt+Shift+M'},
    keys:{'grab-region':'Alt+Shift+G','grab-monitor':'Alt+Shift+M'},
    choices:['Alt+Shift+G','Alt+Shift+M','Alt+K'],error:'' },
  shortcuts: {keys:{'grab-region':'Alt+Shift+G','grab-monitor':'Alt+Shift+M'},source:'Default shortcuts'},
  recent:Array.from({length:12}, (_,i)=>({
    label:['22.53s Evening walk at the harbour','Region','Monitor 2'][i%3],
    time:Date.now()-i*60000, id:String(i), width:1920,height:1080,thumb:thumbs,file:'Pictures\\Frame example '+i+'.png'
  }))
}
window.orca = {plugin: {on(){}, async request(name){return reply[name]}}}
"""

def main():
    DEST.mkdir(exist_ok=True, parents=True)
    html = (ROOT / 'src/panel.html').read_text(encoding='utf8')
    css = (ROOT / 'src/panel.css').read_text(encoding='utf8')
    js = (ROOT / 'src/panel.js').read_text(encoding='utf8')
    html = html.replace('<link rel="stylesheet" href="panel.css">', '<style>'+css+'</style>')
    html = html.replace('<script type="module" src="panel.js"></script>',
                        '<script type="module">'+HOST+'\n'+js+'</script>')
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=['--disable-background-networking'])
        page = browser.new_page(offline=True)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_content(html)
        page.wait_for_selector('#recent .item')
        for theme in ('dark','light'):
            if theme == 'light':
                page.add_style_tag(content=""":root {color-scheme:light;--orca-background:white;
                  --orca-foreground:#212329;--orca-muted-foreground:#515962;--orca-border:#c8cdd2;
                  --orca-primary:#1556be;--orca-primary-foreground:white;--orca-secondary:#eceef2}""")
            for width in (200,220,280,350,540):
                page.set_viewport_size({'width':width,'height':800})
                page.evaluate("document.querySelector('#shortcuts').open = true")
                page.wait_for_function("document.querySelector('#regionKeys').textContent === 'Alt+Shift+G'")
                overflow = page.evaluate("""() => Array.from(document.querySelectorAll(
                  'html,body,fieldset,#recent,.item,.reuse,.pair,.keys,#hotkeyControls'
                )).filter(el => el.scrollWidth > el.clientWidth+1).map(el=>el.tagName+'#'+el.id)""")
                assert not overflow, (width,overflow)
                page.screenshot(path=DEST/f'{theme}-{width}.png', full_page=True)
        assert not errors, errors
        browser.close()
    print('Ten layouts passed at 200, 220, 280, 350 and 540 px in dark and light themes.')


if __name__ == '__main__':
    main()
