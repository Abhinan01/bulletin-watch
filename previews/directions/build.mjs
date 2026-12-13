import { readFileSync as read, writeFileSync as write } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const text=file=>read(file,'utf8');
const data=(file,type)=>'data:'+type+';base64,'+read(file).toString('base64');
const bundle=await build({absWorkingDir:process.cwd(),entryPoints:['app.ts'],bundle:true,write:false,format:'iife',target:'es2022',legalComments:'none'});
const fonts=['newsreader','public-sans','ibm-plex-sans'];
const fontCSS=fonts.map(name=>'@font-face {font-family:'+name+';font-style:normal;font-weight:100 900;font-display:swap;src:url('+data('assets/'+name+'.woff2','font/woff2')+') format("woff2")}').join('\n');
const page=text('page.html')
  .replace('/* STYLES */',()=>fontCSS+text('layout.css'))
  .replace('ELLIS_IMAGE',data('../../public/ellis-island.jpg','image/jpeg'))
  .replace('LIBERTY_IMAGE',data('assets/highsmith.jpg','image/jpeg'))
  .replace('/* SCRIPT */',()=>bundle.outputFiles[0].text);
const gallery=text('gallery.html').replace('__CONTENTS__',()=>JSON.stringify(page).replaceAll('<','\\u003c'));
const licenses=fonts.map(font=>text('assets/'+font+'-license.txt')).join('\n');
write('../design-preview.html',gallery.replace('</body>','<template id="font-licenses">'+licenses.replaceAll('<','&lt;')+'</template></body>'));
