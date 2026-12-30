/* Pixel artwork is drawn once per building. All positions are in world pixels. */
const Pixels = (()=>{
  'use strict';
  const w=240,h=236,ink='#121837',ice='#f2fbff',snow='#a4caff',gold='#ffd46b';
  const alphabet={
    'У':'101/101/101/011/001/001/110','Т':'11111/00100/00100/00100/00100/00100/00100',
    'Ж':'1001001/1001001/0101010/0011100/0101010/1001001/1001001','Ц':'10010/10010/10010/10010/10010/11111/00001',
    '0':'1111/1001/1001/1001/1001/1001/1111','1':'010/110/010/010/010/010/111',
    '2':'1111/0001/0001/1111/1000/1000/1111','3':'1111/0001/0001/0111/0001/0001/1111',
    '4':'1001/1001/1001/1111/0001/0001/0001','5':'1111/1000/1000/1111/0001/0001/1111',
    '6':'1111/1000/1000/1111/1001/1001/1111','7':'1111/0001/0001/0010/0010/0100/0100',
    '8':'1111/1001/1001/1111/1001/1001/1111','9':'1111/1001/1001/1111/0001/0001/1111',
    '-':'000/000/000/111/000/000/000','!':'11/11/11/11/11/00/11'
  };
  function painter(c){
    c.imageSmoothingEnabled=false;
    const r=(x,y,a,b,color)=>{c.fillStyle=color;c.fillRect(Math.round(x),Math.round(y),a,b)};
    const dot=(x,y,color)=>r(x,y,1,1,color);
    function line(x,y,xx,yy,color){
      x=Math.round(x);y=Math.round(y);xx=Math.round(xx);yy=Math.round(yy);
      const dx=Math.abs(xx-x),sx=x<xx?1:-1,dy=-Math.abs(yy-y),sy=y<yy?1:-1;
      let e=dx+dy;
      for(;;){
        dot(x,y,color);if(x===xx && y===yy)return;
        const t=2*e;
        if(t>=dy){e+=dy;x+=sx}
        if(t<=dx){e+=dx;y+=sy}
      }
    }
    function disk(x,y,n,color){
      for(let j=-n;j<=n;j++){
        const d=Math.round(Math.sqrt(n*n-j*j));
        r(x-d,y+j,2*d+1,1,color);
      }
    }
    function box(x,y,a,b,color,edge=ink,lit){
      r(x,y,a,b,edge);r(x+1,y+1,a-2,b-2,color);
      if(lit)r(x+1,y+1,a-2,1,lit);
    }
    function words(text,x,y,color,scale=1){
      const glyphs=Array.from(text,ch=>alphabet[ch].split('/'));
      const full=glyphs.reduce((n,g)=>n+g[0].length+1,-1);
      let left=x-Math.floor(full*scale/2);
      for(const rows of glyphs){
        rows.forEach((row,j)=>{for(let i=0;i<row.length;i++)if(row[i]==='1')r(left+i*scale,y+j*scale,scale,scale,color)});
        left+=(rows[0].length+1)*scale;
      }
    }
    function sprite(x,y,pal,rows,scale=1){
      rows.forEach((row,j)=>{
        for(let i=0;i<row.length;i++)if(pal[row[i]])r(x+i*scale,y+j*scale,scale,scale,pal[row[i]]);
      });
    }
    function light(x,y,n,color){
      const g=c.createRadialGradient(x,y,0,x,y,n);g.addColorStop(0,color);g.addColorStop(1,'transparent');
      r(x-n,y-n,2*n,2*n,g);
    }
    function fade(x,y,a,b,col){
      const g=c.createLinearGradient(x,y,x,y+b);
      col.forEach((v,i)=>g.addColorStop(i/(col.length-1),v));r(x,y,a,b,g);
    }
    return {r,dot,line,disk,box,words,light,fade,sprite};
  }
  function landscape(c,b,rooms){
    const {r,dot,line,box,disk,words,light,fade,sprite}=painter(c);
    let seed=3271+b*709;
    function roll(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/4294967296*n)}
    function pine(x,y,n,dark,bright){
      r(x-1,y-n*5,3,n*5,'#161b3d');
      for(let i=0;i<4;i++){
        const level=y-n*5+i*n,size=n+i*2;
        for(let j=0;j<size+3;j++){
          const a=Math.round(j*.68);
          r(x-a,level+j,2*a+1,1,dark);
          if(j<5+i*1.5)r(x-a,level+j,2*a+1,1,bright);
          if(j%3===0)r(x-a,level+j,Math.max(1,a-1),1,'#5589c9');
        }
      }
    }
    function streak(x,y,n,color){
      r(x-n,y,2*n+1,1,color);r(x,y-n,1,2*n+1,color);
    }
    function lamps(x,y,len,drop,n){
      for(let i=0;i<len;i++){
        const u=i/(len-1),p=y+Math.round(drop*4*u*(1-u));
        dot(x+i,p,'#242543');
        if(i%6===2){
          const col=['#f97660','#ffdd55','#65eead','#67dcff','#ffb9cf'][n++%5];
          r(x+i,p,1,3,'#222449');r(x+i-1,p+2,2,2,col);
          light(x+i,p+3,4,col+'40');dot(x+i,p+2,'#fff6af');
        }
      }
    }
    function cityWindow(x,y,a=15,q=26){
      box(x-1,y,a+2,q+2,'#9b6158','#834753');
      box(x,y,a,q,'#ffdea2','#543351','#fff4c4');
      fade(x+2,y+2,a-4,q-5,['#455999','#af96d4','#ffcb92']);
      for(let j=2;j<a-3;j+=4){
        const t=roll(9)+3;r(x+j,y+q-t-2,4,t,'#384471');
        r(x+j+1,y+q-t,1,1,gold);if(t>5)dot(x+j+2,y+q-5,'#b4d7ff');
      }
      r(x+Math.floor(a/2)-1,y+1,2,q-3,'#ffc980');
      r(x+1,y+8,a-2,2,'#ffda96');r(x-2,y+q-2,a+4,2,'#ffddac');
      line(x+3,y+6,x+6,y+3,'#c2efff84');
    }
    fade(0,0,w,h,b?['#1a245a','#b071a7','#efa37e','#42619c']:['#162552','#445798','#9e9ee4','#4674bb']);
    light(46,45,65,b?'#f39c9755':'#80afff50');
    for(let i=0;i<68;i++){
      const x=roll(240),y=roll(56);
      if(i%10===0)streak(x,y,1,'#fff1c8');
      else dot(x,y,i%3?'#dcecffb5':ice);
    }
    const moon=b?32:206;
    light(moon,16,19,'#ffeb9566');disk(moon,15,7,'#fff4ba');disk(moon-3,12,6,b?'#2a2a62':'#213464');
    for(let i=0;i<18;i++){
      const a=roll(12)+8,x=i*15-6,y=roll(38)+53;r(x,y,a,104,'#333f79');
      r(x+2,y-2,a-5,2,'#5766a2');
      for(let j=0;j<20;j++)r(x+2+roll(a-4),y+3+roll(56),2,2,roll(2)?'#ffcd8b':'#6574aa');
    }
    for(let i=0;i<24;i++)pine(i*11,160+roll(26),13+roll(10),'#192c59','#799bd3');
    r(0,175,240,64,'#7fabe2');
    for(let i=0;i<60;i++)disk(roll(240),190+roll(40),9+roll(8),i%2?'#a1c6f6':'#bbdcff');
    // Snowy brick shell, parapet and illuminated campus sign.
    r(11,42,218,170,'#122044');r(13,40,214,169,'#823e49');
    for(let i=0;i<3;i++){
      const x=[41,168,184][i],dy=i===2?3:0;
      box(x,19+dy,10,19,'#9a535a',ink,'#cc7663');r(x-2,18+dy,14,4,ink);r(x-2,17+dy,14,3,ice);r(x+1,22+dy,3,12,'#dc866d');
    }
    for(let j=0;j<13;j++){
      const dx=Math.floor(j*1.7);
      r(27-dx,27+j,186+dx*2,1,ink);
      r(29-dx,27+j,182+dx*2,1,j<4?ice:j<7?'#c2e0ff':j%3?'#31548b':'#28406e');
    }
    r(6,37,228,7,ink);r(7,38,226,4,'#5677a9');r(7,37,226,3,ice);
    for(let x=8;x<232;x+=roll(7)+3)r(x,39,2,roll(4)+1,'#d7efff');
    for(const x of [57,162]){
      box(x,23,21,13,'#434b7d');box(x+4,26,13,9,'#ffb34e','#1c2952','#fff7a4');
      r(x+10,26,1,8,'#794055');r(x-1,21,23,3,ice);
      r(x+2,20,16,1,ice);
    }
    // A small neon sign with snow caps.
    box(91,16,58,25,'#943e36',ink,'#f18258');
    box(94,18,52,21,'#303864','#ffb369','#48508e');
    words('УТЖТ',120,23,'#ac593e',2);words('УТЖТ',120,22,'#ffdc72',2);
    r(91,14,58,3,ice);r(97,13,21,1,ice);r(123,12,18,2,ice);
    r(140,16,6,2,'#bcddfc');r(143,17,2,3,'#bcddfc');
    function bench(x,y){
      box(x,y,24,4,'#ae6747','#592f40','#f2a260');
      for(const j of [2,19])r(x+j,y+4,3,6,'#553445');
      r(x+4,y+4,14,2,'#643549');
      r(x+2,y+9,3,1,'#eb9054');
    }
    function pot(x,y){
      box(x-4,y-6,9,7,'#b44831','#622841','#f0763f');r(x-5,y-6,11,2,'#ff9748');
      line(x,y-6,x-1,y-17,'#195348');
      for(let j=0;j<5;j++){
        const s=j%2?1:-1,p=y-9-j*2;
        line(x,p,x+s*4,p-4,'#185540');r(x+(s>0?2:-5),p-5,4,4,'#277153');r(x+(s>0?3:-5),p-5,3,1,'#90cc68');
      }
    }
    function prop(id,x,y){
      c.save();c.translate(x,y);
      const frame=(color='#293957')=>box(-12,-26,25,22,color,'#6a3545','#e3895c');
      if(id===0){
        disk(0,-18,11,'#823d37');disk(0,-18,10,'#442e40');disk(0,-18,8,'#ffedb9');
        for(const [x,y] of [[0,-25],[0,-11],[7,-18],[-7,-18]])r(x,y,1,2,'#855137');
        line(0,-18,-4,-22,ink);line(0,-18,4,-21,ink);r(-1,-18,3,2,'#ca5148');
        r(-8,-4,16,1,'#9f5d46');r(-7,-3,14,1,'#ffdda0');
      }else if(id===1){
        bench(-12,-4);box(-12,-20,19,14,'#5de3ed',ink,ice);
        r(-10,-18,15,10,'#31629b');r(-9,-17,12,1,ice);r(-9,-15,6,1,'#96edfa');
        r(-9,-13,10,1,'#7dffd0');r(-9,-11,4,1,'#eaffe5');
        r(-4,-6,3,2,ink);r(-8,-5,11,1,'#646681');r(-8,-4,12,1,'#9eb0bb');
        box(8,-18,6,14,'#494c69');r(9,-15,4,1,ink);dot(11,-8,'#86ffc4');
        light(-4,-14,14,'#5cebff35');
      }else if(id===2){
        frame('#633943');box(-11,-25,23,19,'#166458','#ffc579','#448269');
        const col='#fffad5';words('2',-6,-20,col);words('2',6,-20,col);
        r(-2,-17,5,1,col);r(0,-19,1,5,col);r(-13,-6,27,2,'#b56038');r(-5,-7,4,1,ice);
      }else if(id===3){
        box(-10,-29,21,14,'#ffe6b1','#633546','#ffffcd');
        box(-5,-25,11,8,'#fff3cf','#dc4c28');
        r(-7,-19,14,2,'#ff6237');
        for(let i=-5;i<6;i+=2)line(i,-17,Math.round(i*.64),-11,ice);
        r(-4,-11,8,1,ice);disk(-5,0,6,'#752d25');disk(-5,0,5,'#fa7630');
        line(-10,0,0,0,'#742b32');line(-5,-5,-5,5,'#742b32');r(-8,-4,2,1,'#ffc25f');
      }else if(id===4){
        box(-11,-24,23,19,'#f1e7ca','#5e4054',ice);
        r(-2,-20,5,11,'#148264');r(-5,-17,11,5,'#148264');r(7,-14,1,3,'#824b45');
      }else if(id===5){
        r(-2,-8,5,14,'#65302e');r(-5,2,11,4,'#b44839');
        for(let i=0;i<3;i++){
          for(let j=0;j<15;j++){
            const a=Math.floor((j+2)*(.55+i*.1));
            r(-a,-29+i*7+j,1+2*a,1,j<5?'#64b762':j<11?'#268962':'#135547');
          }
        }
        for(const [x,y] of [[2,-24],[-4,-17],[4,-15],[-7,-5],[6,-4],[0,-10]]){
          r(x,y,2,3,x>0?'#ffe669':'#f75947');dot(x,y,ice);
        }
        streak(0,-30,3,'#ffdf39');disk(0,-30,1,'#fff3ae');
        box(3,0,8,6,'#f76649','#8b3735',gold);r(6,0,2,6,gold);
      }else if(id===6){
        frame('#405385');disk(0,-16,8,'#ffd56d');disk(0,-15,7,'#405385');
        for(const i of [-9,5]){box(i,-17,6,10,'#ff9944','#532e56','#ffe995');}
        line(6,-8,2,-6,'#ffd56d');
      }else if(id===7){
        box(-11,-28,23,34,'#5d3143','#4f2c3c','#e99555');
        for(let j=0;j<3;j++){
          r(-10,-19+j*10,21,2,'#e69b53');
          for(let i=0;i<6;i++){const a=5+roll(4);r(-9+i*3,-19+j*10-a,2,a,['#5ed2ba','#f18461','#ffc554','#8baae8'][roll(4)]);dot(-9+i*3,-18+j*10-a,'#ffe8b1')}
        }
      }else if(id===8){
        bench(-12,-4);r(-6,-6,13,2,'#71402e');r(-1,-12,3,7,'#55394c');
        disk(0,-16,10,'#164360');disk(0,-16,9,'#339aff');
        r(-6,-22,6,5,'#71cf70');r(-4,-18,8,4,'#4ab767');r(-2,-14,3,5,'#54bf6d');r(4,-22,3,3,'#72dd96');
        r(-4,-24,7,1,ice);r(6,-16,2,3,'#62dba5');line(-8,-9,6,-25,'#c2faff6a');
      }else if(id===9){
        frame('#6d5772');
        for(let i=0;i<6;i++)r(-i*2,-24+i,i*4+1,1,'#ffde98');
        for(let i=-8;i<=8;i+=5){r(i,-18,3,9,'#fff3c1');r(i+2,-17,1,8,'#e1ac79')}
        r(-10,-9,21,2,'#ffd89c');
      }else if(id===10){
        r(-1,-28,3,34,ink);box(-6,-30,13,29,'#3b3e50',ink,'#62586d');
        for(let i=0;i<3;i++){
          disk(0,-25+9*i,4,ink);disk(0,-25+9*i,3,['#ff4e3b','#ffc64d','#50ef92'][i]);dot(-1,-26+i*9,ice)
        }
        box(-6,3,13,3,'#455178');
      }else{
        bench(-12,-4);light(0,-19,20,'#fff68eaa');
        disk(0,-20,9,'#ab5026');disk(0,-20,8,'#ffb630');disk(0,-20,6,'#fff4a8');
        r(-4,-15,9,5,'#ffd94a');r(-3,-11,7,6,'#4d4260');r(-2,-10,5,2,'#a2bbb6');
        r(-6,-6,13,2,'#724140');r(-3,-24,3,4,'#fffde6');
        for(let s of [-1,1])line(9*s,-28,11*s,-30,'#fff4bf')
      }
      c.restore();
    }
    // ROOMS
    const palettes=[
      ['#b65545','#ffcc7b','#f4ac59','#953d3f','#fc7b43','#b34035'],
      ['#507888','#c1ebca','#9fd2b2','#2a686a','#41ac94','#217d75'],
      ['#b55348','#ffb776','#f9955d','#993c40','#f56348','#b04746'],
      ['#5b417a','#e6b3cc','#c386b0','#674778','#a66cbb','#6a4f91'],
      ['#476e92','#96dedd','#8eb7c9','#345d83','#488ccc','#2a5b99'],
      ['#9e563b','#ffd77d','#ffb95d','#994635','#df7150','#af4142']
    ];
    function wall(id,x,y,flip){
      const [edge,bright,low,panel,door,base]=palettes[(id + b*3)%6];
      const center=x+39+(flip?-4:4), end=flip?x+64:x+14,win=flip?x+5:x+60;
      fade(x,y,78,40,[edge,bright,low]);r(x,y+30,78,10,panel);
      r(x,y+29,78,2,edge);r(x,y+29,78,1,bright);
      for(let j=x;j<x+76;j+=9){r(j,y+31,1,8,'#26112f44');r(j+1,y+31,1,8,'#fcedbb34')}
      r(x,y+39,78,3,'#522d43');
      for(let j=0;j<12;j++)r(x+1+roll(68),y+5+roll(22),roll(5)+2,1,'#ffe7b129');
      r(x,y,78,3,'#432d48');r(x+2,y+2,74,1,'#ffd57c');r(x,y+3,78,1,'#4e254152');
      light(center,y+10,25,'#ffec945c');
      cityWindow(win,y+10,14,24);
      r(win-1,y+8,17,3,'#763948');r(win-1,y+8,17,1,'#e56f5a');
      if([0,2,3,5,7,9,10].includes(id))pot(win+(flip?6:8),y+42);
      prop(id,end,y+36);
      // Door and illuminated enamel plate.
      r(center-14,y+10,30,32,'#4a1f3849');
      box(center-13,y+8,27,34,'#714448','#42283c','#ffda91');
      box(center-11,y+10,23,32,base,'#3e2d46',door);
      r(center-9,y+12,18,26,door);r(center-10,y+12,1,28,bright);
      box(center-6,y+20,12,8,'#fbd883','#744047','#fff397');
      r(center-5,y+22,10,5,'#efaa52');
      line(center-3,y+26,center+1,y+22,'#fff291');
      r(center-5,y+31,11,6,base);r(center-4,y+32,9,5,door);
      r(center+7,y+28,3,6,'#493149');r(center+5,y+29,4,2,gold);r(center+6,y+29,3,1,ice);
      r(center-14,y+40,29,2,'#763a3d');r(center-14,y+40,29,1,'#ffc177');
      box(center-14,y+6,29,12,'#243252',ink,'#575070');
      words(rooms[id].number,center,y+9,'#ffefc2');
      for(const s of [-1,1])dot(center+12*s,y+12,'#ffa45e');
      r(x,y+42,78,10,'#b97565');
      r(x,y+43,78,4,'#e1966b');r(x,y+48,78,4,'#d08866');
      for(let j=0;j<4;j++)r(x+8+j*17,y+43+5*(j%2),1,4,'#9b6156');
      r(center-10,y+42,21,3,'#6d3543');r(center-8,y+42,17,2,'#b0463a');
      r(x,y+52,78,2,'#6c3643');r(x,y+54,78,2,ink);
      for(let j=0;j<10;j++)dot(x+roll(76),y+44+roll(7),'#f2cd7aaa');
      for(const d of [14,68]){
        const a=x+d;r(a-5,y+3,10,2,'#8e5742');r(a-4,y+4,8,2,'#fffbc9');
        light(a,y+6,10,'#fff09466');
      }
    }
    function stair(y,reverse){
      const sx=reverse?102:137,sign=reverse?1:-1;
      for(let i=0;i<14;i++){
        const xx=Math.round(sx+sign*i*2.52),yy=y+i*4;
        r(xx-4,yy,9,6,'#131b38');r(xx-3,yy,7,4,'#545681');r(xx-3,yy,6,1,'#f9ce87');
        if(i%3===0)r(xx+3*sign,yy-9,1,10,'#1c274c');
      }
      line(sx+sign*3,y-10,sx+sign*36,y+43,'#151e40');
      line(sx+sign*3,y-11,sx+sign*36,y+42,'#e49759');
    }
    fade(95,44,50,164,['#5c526e','#323158','#4b4269','#262946']);
    for(let i=0;i<3;i++){
      const y=44+56*i;
      wall(b*6+i*2,18,y,false);wall(b*6+i*2+1,144,y,true);
      r(96,y,48,3,'#1b223f');r(98,y+3,44,1,'#86627a');
      cityWindow(111,y+9,18,26);
      r(96,y+40,48,2,'#282341');
      r(96,y+42,48,10,'#70627d');
      r(96,y+47,48,1,'#504864');
      r(96,y+52,48,4,'#232244');r(96,y+52,48,1,'#b3735b');
      for(const x of [94,141]){
        box(x,y,5,54,'#5e3a56','#32213d','#be7254');
        r(x+1,y+3,1,48,'#995653');r(x-1,y+2,7,3,'#60374e');
      }
      for(const x of [13,221]){
        r(x,y,6,55,'#8d484c');r(x,y,1,55,'#392241');
        for(let j=0;j<55;j+=5){r(x,y+j,6,1,'#492543');r(x+(j%2?2:4),y+j,1,5,'#62273e')}
        r(x+1,y,2,54,'#e1877033');
      }
      const floor=['2','1','Ц','3','2','1'][b*3+i];
      box(6,y+16,12,15,'#2c3557',ink,'#665872');words(floor,12,y+20,'#ffeaba');
      r(9,y+16,6,1,ice);
    }
    stair(90,false);stair(146,true);
    for(let x of [0,1,2,3])lamps(11+x*55,41,54,4,x);
    r(9,210,222,6,ink);r(9,211,222,2,'#6a5072');
    for(let i=0;i<3;i++){r(99-3*i,211+i*4,42+6*i,4,'#51618d');r(99-3*i,211+i*4,42+6*i,2,'#dae9ff')}
    for(const x of [0,150]){
      r(x,214,90,9,'#6594cc');r(x,214,90,4,'#daefff');
      for(let j=0;j<14;j++){
        const p=x+3+roll(82);r(p,212-roll(3),7,5,'#d5eaff');
      }
    }
    for(let j=0;j<84;j++)r(roll(w),222+roll(14),1+roll(6),1,roll(2)?'#e5f4ff':'#8eb8ea');
    for(let j=0;j<4;j++)r(118+3*j+3*(j%2),224+j*3,3,2,'#7697cb');
    pine(3,217,9,'#132f52','#aeedff');pine(236,210,10,'#1e3665','#abe1f7');
    for(const x of [17,223]){
      r(x-1,190,3,34,ink);r(x-3,221,7,3,'#27284b');box(x-5,182,11,13,'#ffe576',ink,ice);
      r(x,184,1,10,'#9c613a');r(x-6,181,13,3,ink);r(x-5,180,11,2,ice);
      r(x-2,179,5,1,snow);light(x,189,17,'#ffb84e80');
    }
    for(let x of [39,51,200]){
      const col=x===51?'#c2394f':x===39?'#21699b':'#208367';
      box(x-6,211,13,11,col,ink,'#ffcf95');r(x-1,212,3,9,'#ffcd57');r(x-5,215,11,2,'#ffcb71');
      r(x-3,209,6,2,gold);r(x,208,2,3,'#ea7b45');
    }
  }
  // SPRITES
  function hero(c,x,y,step=0,right=true,walk=false){
    c.save();c.translate(Math.round(x),Math.round(y));if(!right)c.scale(-1,1);
    const {r,sprite}=painter(c);
    r(-9,-1,18,2,'#19152c55');r(-6,-2,12,2,'#17152a88');
    const swing=walk?[0,2,0,-2][step%4]:0;
    for(const dir of [-1,1]){
      const f=dir===1?1:-5,x=f+dir*swing,dy=dir*swing<0?-1:0;
      r(x-1,-7,6,6,ink);r(x,-6,4,4,'#363962');r(x-1,-3+dy,7,3,ink);
      r(x,-2+dy,5,1,'#ffecb8');r(x+1,-3+dy,3,1,'#e3543e');
    }
    const bob=walk&&step%2?-1:0;
    const pal={'#':'#131733',R:'#c82c40',r:'#f45237',H:'#ff8860',Y:'#ffcc44',y:'#d5791f',W:'#fff6d8',p:'#f4a16d',P:'#ffd5a1',B:'#3478b8',b:'#28558e',L:'#6dc9e7',h:'#4a2532',g:'#814336'};
    sprite(-10,-30+bob,pal,[
      '........#####........',
      '.......#WWWWW#.......',
      '.......#WYWYY#.......',
      '.....####YYY####.....',
      '....#RrrrHHHrrrR#....',
      '...#RrrHrHrHrrrrR#...',
      '...#RrHrHrrrHrrrR#...',
      '..#################..',
      '..#RrrrrrrrrrrrrrR#..',
      '..#RRRrrrRRrRrRRRR#..',
      '..#################..',
      '...#hhggghhhhPPPh#...',
      '...#hhghPPPPPPPPP#...',
      '...#hghhPPP#PPPP##...',
      '...#pPhPPPP#PPPP##...',
      '....#ppPPPPPPPPPP#...',
      '.....##pPPPPPhPP#....',
      '.....############....',
      '...##YYyYYYYYYYYY#...',
      '..#b#yYYyyyyyyyYY#...',
      '.#Bb##yy####YWY##....',
      '.#Lb#BLLBBb#YY#B#....',
      '.#Bb#BBBBBb#YY#b#....',
      '.#bb#bBBbbB#yy#b#....',
      '..##b#bbb#Bb##B#.....',
      '....############.....'
    ]);
    const arm=walk?-swing:0;
    sprite(-6+arm,-10+bob,pal,['.####.','#LLBB#','#BBBB#','#bbbB#','#WWWW#','#ppPP#','.####.']);
    c.restore();
  }
  function cat(c,x,y,blink=false,wag=false){
    c.save();c.translate(Math.round(x),Math.round(y));const {r,sprite}=painter(c);
    r(-11,-1,20,2,'#424e884a');
    const p={'#':ink,o:'#e5682e',O:'#ffad4a',w:'#fff4cb',n:'#8d4030'};
    sprite(4,-11+(wag?1:0),p,['....##','...#ww#','...#OO#','...#oo#','..#OO#','.##OO#','oOoo#','oOO#']);
    sprite(-10,-16,p,[
      '.##.......##.....',
      '.#O#.....#O#.....',
      '.#Oo#####oO#.....',
      '.#OOnOnOnOO#.....',
      '#OOOOnOnOOOO#....',
      '#OOOOOOOOOOO#....',
      blink?'#O##wwwww##O#....':'#OO#wwwww#OO#....',
      '#OwwwonowwwO###..',
      '.#wwwwwwwww#OOO#.',
      '..#OOOOOOO#OnOO#.',
      '..#wwwwOOnOOOnOO#',
      '..#wwwOOnOOOnOOO#',
      '..#wwwOOnOOOOOOO#',
      '..#wwOOOO#OwOOOo#',
      '.#ww#www#wwwwwOO#',
      '.################'
    ]);c.restore();
  }
  function portrait(c,i){
    const {r,disk,box,sprite}=painter(c);
    // Fictional arcade avatars. Colours and silhouettes distinguish teachers.
    const palette=[
      ['#573543','#a05942','#247b9e','#72cdd4'],['#773c30','#d87845','#783c6a','#f7b487'],
      ['#372939','#775055','#376bc1','#8bb7e9'],['#7d5640','#c99663','#336a67','#9edcbc'],
      ['#493147','#92584f','#9e354a','#e8a4ab'],['#874230','#db754c','#338568','#87cccc'],
      ['#403145','#845769','#6951ab','#b0adee'],['#895839','#dfa16a','#355e93','#8eb4dc']
    ];
    const [hair,glint]=palette[i%8],coat=palette[(i+3*Math.floor(i/8))%8][2];
    const bg=palette[(i+5*Math.floor(i/8))%8][3];
    r(0,0,40,40,bg);
    for(let k=0;k<8;k++){r((k*17)%40,k*5,2,2,'#ffffff3e');r(0,36-k*3,40,1,'#fffbdd10')}
    const short=[1,4,7,8,10,16,22,24].includes(i),specs=[0,1,3,7,9,12,17,19,21,22].includes(i);
    if([0,5,11,13,14,18,23].includes(i)){disk(26,9,8,ink);disk(26,9,6,hair);r(25,4,4,2,glint)}
    box(8,10,24,short?14:23,hair);r(11,7,18,12,hair);
    const pal={'#':ink,h:hair,H:glint,C:coat,s:'#e68f68',S:'#ffc394',p:'#e17c70',W:'#fff5da'};
    sprite(4,4,pal,[
      '.....######.....',
      '...##hhhHHh##...',
      '..#hhHHhhhhhH#..',
      '..#hHhhhHhhhh#..',
      '.#hhhhh#SSShhh#.',
      '.#hhhSSSSSSShh#.',
      '.#hhhSSSSSSShh#.',
      '.#hhS##SSSS##h#.',
      '.#shSSSSSSSSSh#.',
      '..#SSS#SSSS#Ss#.',
      '..#sSpSSSSSps#..',
      '...#SSSS##SSS#..',
      '....#ssSSSSs#...',
      '...###SSsss##...',
      '..#CC#WWSSW#C#..',
      '.#ChCC#W##W#CC#.',
      '#CCCCCC#WW#CCCCh',
      'CCCCCCC#CC#CCCCC'
    ],2);
    if(specs){
      for(const x of [12,22]){r(x,20,9,1,ink);r(x,25,9,1,ink);r(x,20,1,6,ink);r(x+8,20,1,6,ink)}
      r(20,21,3,1,ink);
    }
    if([2,10,12,15,20,24].includes(i)){r(12,33,16,3,ice);r(18,33,4,7,'#e04e42')}
    if([0,6,13,15,21].includes(i))r(9,12,6,2,gold);
    if([1,8,16,22].includes(i)){r(16,25,10,2,hair);r(19,26,4,1,ink)}
    if([4,7,10].includes(i)){r(14,28,12,2,hair);r(17,30,6,2,glint)}
  }
  function marker(c,x,y,state){
    const {r,dot,words}=painter(c);
    if(state==='hero'){
      for(let j=0;j<8;j++)r(x-7+j,y+j,15-2*j,1,ink);
      for(let j=0;j<5;j++)r(x-5+j,y+j+1,11-2*j,1,gold);
      r(x-5,y+1,11,1,'#fffaaf');
    }else if(state==='found'||state==='hint'){
      boxAt();words('!',x,y+2,gold);
    }else if(state==='done'){
      boxAt();for(let j=0;j<3;j++)r(x-4+j,y+5+j,2,2,'#75ffc0');
      for(let j=0;j<6;j++)r(x-2+j,y+7-j,2,2,'#75ffc0');
    }else if(state==='empty'){
      r(x-3,y+3,7,5,'#182040');r(x-2,y+5,5,1,'#c7c7d7');
    }
    function boxAt(){r(x-6,y+1,13,9,ink);r(x-5,y,11,11,ink);dot(x,y+11,ink)}
  }
  return {w,h,landscape,hero,cat,portrait,marker};
})();
if (typeof module!=='undefined') module.exports=Pixels;
