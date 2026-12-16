function r(n){const t=new Map;for(const e of n){const o=t.get(e.type);(!o||e.revision>o.revision)&&t.set(e.type,e)}return Array.from(t.values())}export{r as l};
