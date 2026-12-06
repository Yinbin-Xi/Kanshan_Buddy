import { readFile, readdir, writeFile } from 'node:fs/promises';
const frontend = new URL('../frontend/',import.meta.url);
const read = (name,encoding='utf8') => readFile(new URL(name,frontend),encoding);
const [html,css,...modules] = await Promise.all(['index.html','styles.css','cities.mjs','content.mjs','engine.mjs','icons.mjs','transport.mjs','app.mjs'].map(name=>read(name)));
const script = modules.map(code=>code.replace(/^import [^\n]+\n/gm,'').replace(/^export /gm,'')).join('\n');
let document = html.replace('<link rel="stylesheet" href="./styles.css">',`<style>${css}</style>`)
  .replace('<script type="module" src="./app.mjs"></script>',()=>`<script type="module">\n${script.replaceAll('</script','<\\/script')}\n</script>`);

const assetMap = new Map();
for (const filename of (await readdir(new URL('./assets/',frontend))).filter(name=>name.endsWith('.webp'))) {
  const asset = await readFile(new URL('./assets/'+filename,frontend));
  assetMap.set(filename, 'data:image/webp;base64,'+asset.toString('base64'));
}

let scene = await read('scene/index.html');
let gaitScript = await read('scene/gait.js');
let sceneScript = await read('scene/scene.js');
for (const [filename, dataUri] of assetMap) {
  sceneScript = sceneScript.replaceAll('../assets/'+filename, dataUri);
  scene = scene.replaceAll('../assets/'+filename, dataUri);
}
scene = scene.replace('<link rel="stylesheet" href="./scene.css">', `<style>${await read('scene/scene.css')}</style>`)
  .replace('<script src="./gait.js"></script>', () => '<script>' + gaitScript.replaceAll('</script','<\\/script') + '</script>')
  .replace('<script src="./scene.js"></script>', () => '<script>' + sceneScript.replaceAll('</script','<\\/script') + '</script>');

const sceneUrl = 'data:text/html;base64,' + Buffer.from(scene).toString('base64');
document = document.replaceAll('src="./scene/index.html"', 'src="'+sceneUrl+'"');
for (const [filename, dataUri] of assetMap) {
  document = document.replaceAll('./assets/'+filename, dataUri);
}

const destination = process.argv[2] || new URL('../../../../看山小屋.html',import.meta.url);
await writeFile(destination,document);
console.log('Exported offline HTML:', destination);
