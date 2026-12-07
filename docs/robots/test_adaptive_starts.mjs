import {simulate} from './reference_simulation.mjs';
import fs from 'node:fs';
const specs={
14:[[{x:480,y:367,angle:2.4}],[{x:110,y:612,angle:-1.3}],[{x:320,y:326,angle:3.0}],[{x:524,y:669,angle:0.7}]],
15:[[{x:513,y:96,angle:2.0},{x:978,y:113,angle:3.0},{x:145,y:600,angle:0.2}],[{x:112,y:590,angle:3.1},{x:1250,y:743,angle:-1.0},{x:302,y:115,angle:1.1}],[{x:320,y:400,angle:.1},{x:1050,y:390,angle:1.0},{x:500,y:690,angle:2.1}]]};
for(const n of [14,15])for(let i=0;i<specs[n].length;i++){
 const x=simulate(n,specs[n][i],n===14?100000:110000,false,20);
 console.log(JSON.stringify({n,i,win:x.win,frame:x.frame,ms:x.ms,robots:x.robots,cargo:x.cargo}));
}
