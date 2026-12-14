#!/usr/bin/env python3
"""Import a "Louder LA Pages · Design Review" HTML file into the dashboard.

Usage:  python3 -I tools/import_la_design.py <design-review.html> [repo-root]

Writes, unchanged in content and design:
  la-review/pages/NN.html   one standalone page per design (same header, footer,
                            stylesheet, fonts, head and body as the review file builds)
  la-review/pages.json      page list (name, URL, SEO title, description) + review notes

The page HTML is assembled exactly the way the review file's own viewer does it;
only a link handler is added so links between the new pages open inside the
review viewer (and booking links still open Conductly).
"""
import json
import os
import re
import sys

src_path = sys.argv[1]
root = sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
s = open(src_path, encoding="utf-8").read()


def grab(pattern, what):
    m = re.search(pattern, s, re.S)
    if not m:
        sys.exit(f"Could not find {what} in {src_path}")
    return m.group(1)


meta = json.loads(grab(r'<script id="meta" type="application/json">(.*?)</script>', "page list"))
exact = json.loads(grab(r'<script id="exact" type="application/json">(.*?)</script>', "page content"))
nav = grab(r'<template id="preview-nav">(.*?)</template>', "header")
foot = grab(r'<template id="preview-footer">(.*?)</template>', "footer")
css = grab(r"var CSS='([^']+)'", "stylesheet")
notes = re.search(r'<div id="codein">(.*?)</div></aside>', s, re.S)
notes_html = notes.group(1) if notes else ""
date = re.search(r"design review \(([^)]+)\)", s)

url_to_id = {m["url"]: k for k, m in meta.items()}

link_js = """<script>/* review copy: links between the new pages stay in the review viewer */
(function(){var LA=%s;
function inViewer(){try{return window.parent!==window}catch(e){return true}}
document.addEventListener('click',function(e){
 if(document.documentElement.classList.contains('rv-commenting'))return;
 var a=e.target.closest&&e.target.closest('a[href]');if(!a)return;var h=a.getAttribute('href');if(!h||h.charAt(0)==='#')return;
 if(h.charAt(0)==='/'){e.preventDefault();var k=LA[h.split('#')[0].split('?')[0]];
  if(inViewer()){parent.postMessage({la:'nav',href:h},'*');}
  else if(k){location.href=k+'.html';}
  else{window.open('https://www.louderla.com'+h,'_blank','noopener');}}
 else if(a.closest('.navbar-new,.footer')){e.preventDefault();window.open(h,'_blank','noopener');}
},true);})();<\\/script>""".replace("<\\/script>", "</script>") % json.dumps(url_to_id)

out_dir = os.path.join(root, "la-review", "pages")
os.makedirs(out_dir, exist_ok=True)
pages = []
for k in sorted(meta):
    m = meta[k]
    doc = ('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
           '<meta name="viewport" content="width=device-width, initial-scale=1">'
           '<meta name="robots" content="noindex,nofollow">'
           f'<title>{m["title"]} (design review)</title>'
           f'<link href="{css}" rel="stylesheet">'
           '<script src="https://use.typekit.net/iqu3pmn.js"></script><script>try{Typekit.load();}catch(e){}</script>'
           + exact["head-" + k] + '</head><body>' + nav
           + '<div class="w-embed w-script">' + exact["body-" + k] + '</div>' + foot + link_js + '</body></html>')
    with open(os.path.join(out_dir, k + ".html"), "w", encoding="utf-8") as f:
        f.write(doc)
    pages.append({"id": k, "name": m["name"], "url": m["url"], "title": m["title"], "desc": m.get("desc", "")})

info = {"designDate": date.group(1) if date else "", "pages": pages, "notesHtml": notes_html}
with open(os.path.join(root, "la-review", "pages.json"), "w", encoding="utf-8") as f:
    json.dump(info, f, indent=1, ensure_ascii=False)
print(f"Imported {len(pages)} pages (design date: {info['designDate']}) into {out_dir}")
