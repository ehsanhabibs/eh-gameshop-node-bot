// Generate a searchable inventory of tracked JavaScript declarations.
// Run from repository root: node docs/owner-hub/build-code-map.cjs
const fs=require('node:fs'), path=require('node:path'), cp=require('node:child_process');
const root=cp.execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim();
const files=cp.execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(f=>/\.(?:js|cjs|mjs|ts|tsx|jsx)$/.test(f)&&!f.startsWith('docs/owner-hub/')&&!/(^|\/)(vendor|node_modules|dist|build)\//.test(f));
const entries=[];
for(const file of files){const source=fs.readFileSync(path.join(root,file),'utf8');const symbols=[];source.split(/\r?\n/).forEach((line,i)=>{const m=line.match(/^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\s*\*?\s*|class\s+)([\w$]+)|^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[\w$]+\s*=>)/);if(m)symbols.push({name:m[1]||m[2],line:i+1});});entries.push({file,symbols});}
const output=path.join(root,'docs/owner-hub/code-inventory.json');fs.writeFileSync(output,JSON.stringify({commit:cp.execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),method:'Declaration heuristic; not a full parser or call graph',entries},null,2)+'\n');console.log('Indexed '+entries.length+' files, '+entries.reduce((n,e)=>n+e.symbols.length,0)+' declarations');
