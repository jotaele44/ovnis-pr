import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
test('window title uses the public app name, without repository suffix',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 assert.equal(html.match(/<title>([^<]+)<\/title>/)?.[1],'OVNIs');
});
test('visible sidebar brand omits the repository slug',()=>{
 const sidebar=readFileSync(new URL('../src/components/GlassSidebar.jsx',import.meta.url),'utf8');
 assert.match(sidebar,/<p className="truncate text-sm font-bold tracking-tight text-foreground">OVNIs<\/p>/);
 assert.doesNotMatch(sidebar,/OVNIS · Ovnis-PR/);
});
