// Run from the project root. Write the output outside the project.
const fs=require('node:fs'),path=require('node:path')
const [agent,file,replacement,output]=process.argv.slice(2)
if(!output)throw Error('Usage: node propose.cjs Agent relative-file replacement-file output.json')
const name=path.relative(process.cwd(),path.resolve(file))
if(name.startsWith('..')||path.isAbsolute(name))throw Error('Select a project file')
const read=p=>new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(fs.readFileSync(p))
fs.writeFileSync(output,JSON.stringify({agent,file:name,before:read(file),after:read(replacement)}),{flag:'wx',mode:0o600})
console.log('Proposal ready. Import it in the native dashboard.')
