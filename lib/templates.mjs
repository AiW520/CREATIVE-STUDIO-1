const connect=(from,to)=>({from,to});
const museImage={provider:'muse',model:'muse-image'};
const museVideo={provider:'muse',model:'muse-video'};

const exampleShots=[
 {title:'王宫晨钟',scene:'palace',cast:['siddhartha','channa'],duration:5,shotSize:'远景',angle:'平视',composition:'廊柱三分结构，人物在右侧留白',cameraMotion:'沿廊柱缓慢横移',action:'悉达多停在长廊尽头，车匿持灯候在阶下。',light:'晨光从格栅斜入，石地反光柔和',sound:'远处晨钟，轻微衣料声'},
 {title:'城门外的凝望',scene:'palace',cast:['siddhartha','channa'],duration:5,shotSize:'中近景',angle:'肩部高度',composition:'门洞框住前景，焦点落在悉达多眼睛',cameraMotion:'从车匿肩后缓慢推进',action:'车匿推开门，悉达多第一次认真打量宫墙之外。',light:'逆光，面部保留微暖反射',sound:'门轴摩擦与远处集市'},
 {title:'渡口的水声',scene:'river',cast:['siddhartha','channa'],duration:5,shotSize:'全景',angle:'近水面低机位',composition:'渡船系绳横过画面下缘，二人分处两侧',cameraMotion:'贴水向左跟移',action:'悉达多伸手触水，车匿放下船桨后退半步。',light:'灰蓝暮色，水波映出夕照',sound:'水波、木桨轻碰船舷'},
 {title:'林中相遇',scene:'grove',cast:['siddhartha','sujata'],duration:5,shotSize:'中景',angle:'略低仰拍',composition:'左侧人物、右侧树根构成对角线',cameraMotion:'平稳小幅推近',action:'苏阇多端着陶碗走入树荫，与悉达多交换目光。',light:'树隙投下细小反光，柔和轮廓光',sound:'脚踩落叶，陶碗轻响'},
 {title:'一碗粥',scene:'grove',cast:['siddhartha','sujata'],duration:5,shotSize:'特写',angle:'略高俯视',composition:'手与陶碗位于中心，衣袖颜色清楚可辨',cameraMotion:'固定机位，焦点由陶碗转向手',action:'苏阇多递出陶碗，悉达多双手接住，垂眸致谢。',light:'暖调散射光，碗沿可见细微水汽',sound:'风过树叶，呼吸放缓'},
 {title:'天光初现',scene:'grove',cast:['siddhartha'],duration:5,shotSize:'中景转全景',angle:'平视',composition:'菩提树居中，人物占画面下方三分之一',cameraMotion:'稳定后拉并缓慢抬升',action:'悉达多在树下平静睁眼，风吹动衣角。',light:'第一缕日光从树后浮现，偏中性金色',sound:'树叶与远处流水'},
];

const exampleEntities=[
 ['siddhartha','character','悉达多','三十岁左右，肩窄身长，黑色卷发束低髻，眉间浅痣，浅赭色亚麻长袍，赤足。轮廓眼神沉静，离宫后沿用同一件无纹长袍。'],
 ['channa','character','车匿','四十岁左右，宽肩，深棕肤色，浓密短须，左臂旧布护腕，墨蓝粗布上衣和短靴。'],
 ['sujata','character','苏阇多','二十余岁，身量娇小，深黑长辫搭左肩，靛青披肩、米白裙，随身携土红陶碗。'],
 ['palace','scene','迦毗罗卫王宫','砂岩长廊通向城门，连续浅色石柱，地面细花纹，避免现代材质。'],
 ['river','scene','暮色渡口','缓流、小木船、低矮芦苇和泥沙坡，灰蓝远岸，日落在右后方。'],
 ['grove','scene','尼连禅河畔林地','开阔林地，中央是冠幅宽大的菩提树，地面有突起树根、落叶和薄雾。'],
];

// Keep both generation prompts consistent with the shot shown in the editor.
export function editSkillShot(node,title,action){
 const {shotSize,angle,composition,light,cameraMotion}=node.fields;
 const stillPrompt=[title,shotSize,angle,composition,light,action].filter(Boolean).join('，');
 const videoPrompt=[action,'运镜 '+cameraMotion,light,shotSize,angle,'保持外观和空间连续，避免无动机切换'].filter(Boolean).join('，');
 return {...node,title,text:action,fields:{...node.fields,action,stillPrompt,videoPrompt}};
}

function production({title,theme,outline,style,entities,shots,video=true}){
 const nodes=[],edges=[];
 const add=(id,type,title,x,y,options={})=>nodes.push({id,type,title,x,y,text:'',assetId:'',...options});
 const link=(...items)=>{for(let i=1;i<items.length;i++)edges.push(connect(items[i-1],items[i]));};
 add('world','world','世界观',40,40,{text:theme});
 add('script','script','故事大纲',330,40,{text:outline});
 add('style','style','美术基调',620,40,{text:style});
 link('world','script');
 entities.forEach(([id,type,name,text],index)=>add(id,type,name,40,300+index*370,{text,fields:{identity:id}}));
 const timelineX=video?1760:1460;
 if(video){
  add('timeline','timeline','剪辑时间线',timelineX,280);
  add('export','export','导出成片',timelineX+290,280);
  link('timeline','export');
 }
 shots.forEach((shot,index)=>{
  const order=String(index+1),key=order.padStart(2,'0'),y=280+index*450;
  const {title:caption,scene,cast=[],duration=5,shotSize='中景',angle='平视',composition='',cameraMotion='固定',action,light='',sound=''}=shot;
  add('shot-'+key,'shot',caption,620,y,editSkillShot({fields:{
   order,duration:String(duration),shotSize,angle,composition,cameraMotion,light,sound,
  }},caption,action));
  link('script','shot-'+key);
  link('style','shot-'+key);
  if(scene)link(scene,'shot-'+key);
  cast.forEach(id=>link(id,'shot-'+key));
  add('image-'+key,'image','静帧 '+key,910,y,museImage);
  link('shot-'+key,'image-'+key);
  if(video){
   add('video-'+key,'video','视频 '+key,1200,y,museVideo);
   add('review-'+key,'review','审核 '+key,1490,y,{fields:{order,duration:String(duration)}});
   link('image-'+key,'video-'+key,'review-'+key,'timeline');
   link('shot-'+key,'video-'+key);
  }else{
   add('output-'+key,'output','静帧预览 '+key,1200,y);
   link('image-'+key,'output-'+key);
  }
 });
 return {name:title,document:{nodes,edges},requires:video?['muse-image','muse-video']:['muse-image']};
}

function basicVideo(name,text,reference=false,requiresFrames=false){
 /** @type {{id:string,type:string,title:string,x:number,y:number,text?:string,assetId?:string,provider?:string,model?:string}[]} */
 const nodes=[
  {id:'intent',type:'prompt',title:'镜头提示词',x:40,y:180,text},
  {id:'video',type:'video',title:'生成镜头',x:620,y:180,...museVideo},
  {id:'preview',type:'output',title:'镜头预览',x:910,y:180},
 ];
 const edges=[connect('intent','video'),connect('video','preview')];
 if(reference){
  nodes.push({id:'reference',type:'asset',title:requiresFrames?'首帧':'镜头参考',x:330,y:430,assetId:''});
  edges.push(connect('reference','video'));
 }
 if(requiresFrames){
  nodes.push({id:'tail-frame',type:'asset',title:'尾帧',x:620,y:490,assetId:''});
  edges.push(connect('tail-frame','video'));
 }
 return {name,document:{nodes,edges},requires:['muse-video'],requiresFrames};
}

const shot=(title,action,scene,cast,options={})=>({title,action,scene,cast,...options});
const character=['lead','character','主角','成年角色，外形轮廓清晰。为正面或全身参考选一张已批准的图片，服装贯穿全片。'];
const pair=['support','character','对手戏角色','外观与主角有明显区分。为此角色单独确定身高、发型和服装。'];
const backdrop=['stage','scene','主场景','明确场景的空间结构、主要光源与可以反复辨认的视觉元素。'];
const style='以清晰构图、统一材质和可辨识的空间关系为基准。控制曝光变化，保持角色特征和服装一致。';
const linear=(title,theme,outline,shots,options={})=>production({
 title,theme,outline,style,entities:[character,backdrop],shots,...options,
});

const originals=[
 linear('单角色动画短片','一名旅行者在日落前返回故乡。','主角寻找方向，在熟悉的河岸认出归途。',[
  shot('找到旧路标','旅行者停步，擦去路标上的薄尘。','stage',['lead']),
  shot('认出故乡','旅行者绕过石墙，看见故乡的灯光。','stage',['lead'],{cameraMotion:'向右平移'}),
 ]),
 linear('多角色对话动画','图书馆闭馆前，两位旧友碰面。','用建立镜头和正反打呈现意外重逢。',[
  shot('双人建立镜头','两位旧友隔着书桌停下脚步。','stage',['lead','support'],{shotSize:'全景'}),
  shot('第一句对白','主角抬眼，压低声音问候。保持视线方向。','stage',['lead'],{angle:'对手肩后'}),
  shot('无声回应','对手停顿后微笑，从右向左看。','stage',['support'],{angle:'角色肩后'}),
 ],{entities:[character,pair,backdrop]}),
 linear('电影级故事分镜','夜里，一封匿名信改变了一次会面。','先建立外部空间，再展示信件细节与主人公反应。',[
  shot('夜巷','主角在昏暗巷口驻足。','stage',['lead'],{shotSize:'大全景',light:'单盏街灯'}),
  shot('匿名信','手指从信封里抽出折叠的纸。','stage',['lead'],{shotSize:'特写'}),
  shot('反应','主角越过纸张边缘看向对街。','stage',['lead'],{shotSize:'近景'}),
 ],{video:false}),
 linear('3D 动画短片','小型维修机器人在无人空间站重启天线。','故障、攀爬、恢复通信。',[
  shot('检查故障','机器人抬头确认折断的天线。','stage',['lead'],{shotSize:'全景'}),
  shot('恢复通信','机器人插入备件，面板指示灯由红转绿。','stage',['lead'],{shotSize:'近景'}),
 ],{style:'高品质风格化 3D 动画，哑光金属、细小机械磨损、物理合理的阴影。',entities:[
  ['lead','character','维修机器人','橙灰涂装，方形头部，两条短腿，右臂有扳手。'],['stage','scene','空间站外平台','曲面护栏，天线桁架和远方星球轮廓。'],
 ]}),
 linear('产品广告短片','展示一款日常使用的便携音响。','从整体轮廓进入材质细节，最后停留在产品标识。',[
  shot('产品揭幕','轻柔侧光沿音响边缘向前移动。','stage',['product'],{cameraMotion:'半弧形缓慢绕行'}),
  shot('工艺细节','镜头掠过表面织纹和顶部控制旋钮。','stage',['product'],{shotSize:'微距',cameraMotion:'平滑向右移动'}),
 ],{entities:[['product','prop','产品','绑定已批准的产品实拍图，保留外形比例、控件位置和原有标识。'],['stage','scene','摄影棚','中性背景和短阴影，画面四周留出文字排版空间。']]}),
 basicVideo('图生视频镜头制作','固定角色外观、服装和背景。人物先抬头，再平稳转向光源，镜头轻微推进。',true),
 basicVideo('首尾帧视频制作（双参考近似）','请将第一张参考图作为开场构图、第二张参考图作为收尾构图，平滑过渡并保持空间、身份和光线连续。',true,true),
 linear('角色一致性批量出图','同一位访客的角色设定。','同一批准参考图用于正面、侧面和表情测试。',[
  shot('正面','角色着原设服装，正面放松自然站立。','stage',['lead'],{shotSize:'全身'}),
  shot('侧面','角色左侧面站立，保持脸型、佩饰和服装。','stage',['lead'],{shotSize:'全身',angle:'左侧'}),
  shot('表情','角色眉毛略上抬，嘴角自然微笑。','stage',['lead'],{shotSize:'特写'}),
 ],{video:false}),
 linear('场景一致性批量出图','同一块内院空间的三种观察方式。','固定主要家具和窗门，只改变拍摄位置或光线。',[
  shot('室内全景','完整呈现固定家具和出入口，无遮挡。','stage',[],{shotSize:'大全景'}),
  shot('对角机位','从对角线观察同一布局，保持门窗和家具位置。','stage',[],{angle:'对角高机位'}),
  shot('黄昏状态','沿初始全景构图拍摄，窗光切换为暖调暮色。','stage',[],{light:'暖色窗光与微弱室内补光'}),
 ],{video:false,entities:[backdrop]}),
 linear('完整 AI 影视制作工作流','在倒数一天的城镇里，摄影师寻找最后一束日光。','设定角色与空间，拍摄发现与告别的场景，审核镜头后剪辑。',[
  shot('寻找','摄影师从空街走向城边，抬头搜寻日光。','stage',['lead']),
  shot('发现','云层打开，摄影师停下并举起相机。','stage',['lead'],{cameraMotion:'稳步推进'}),
 ]),
 production({title:'悉达多：觉醒之路',theme:'古印度的王子从宫廷出发，在人与自然的相遇中学习理解苦难和慈悲。以原创角色造型呈现，避免现代器物。',outline:'悉达多在王宫晨钟中问起宫墙外的世界。告别车匿的途中，他在渡口安静倾听水声。随后在林地遇见苏阇多，接受一碗粥。夜尽天明，在菩提树下睁眼。',style:'电影级 3D 动画，富有表现力的原创角色，柔和自然光，精细砂岩和亚麻材质，控制曝光与景深。',entities:exampleEntities,shots:exampleShots}),
 linear('竖屏短视频广告','一款日常用品在三种生活场景中出现。','用开场吸引注意，再展示使用细节和品牌氛围。',[
  shot('开场亮相','商品从暗部进入光线，第一秒出现清晰轮廓。','stage',['product'],{shotSize:'近景',cameraMotion:'快速但平稳地推近',light:'高反差轮廓光'}),
  shot('使用瞬间','手部自然使用商品，重点展示材质和关键功能。','stage',['product'],{shotSize:'特写',cameraMotion:'跟随手部轻移'}),
  shot('品牌收尾','商品回到干净背景中央，周围留出品牌文字空间。','stage',['product'],{shotSize:'中景',cameraMotion:'缓慢后拉'}),
 ],{entities:[['product','prop','商品','绑定已批准的商品图片，保持外形、色彩、标识和部件位置。'],['stage','scene','拍摄空间','适配竖屏构图，主体留在安全区域，预留字幕与品牌排版位置。']]}),
 {
  name:'电影海报设计',category:'海报与主视觉',summary:'从主题、主体和视觉风格构建可继续调整的海报画面。',requires:['muse-image'],
  document:{nodes:[
   {id:'brief',type:'prompt',title:'海报创意简报',text:'为一部原创电影设计竖版主视觉。明确影片类型、核心人物或物件、情绪、色彩和构图。画面内避免生成可读文字，为标题留出空间。',x:50,y:120},
   {id:'visual',type:'style',title:'视觉规范',text:'建立明确的视觉中心，控制色彩数量与明暗层次。主体边缘清晰，背景细节服务于故事氛围。画面上方或下方留出标题排版空间。',x:50,y:390},
   {id:'poster',type:'image',title:'海报主视觉',x:390,y:200,...museImage},
   {id:'preview',type:'output',title:'海报预览',x:700,y:200},
  ],edges:[connect('brief','poster'),connect('visual','poster'),connect('poster','preview')]},
 },
 linear('商品海报与电商主图','为一件商品建立统一的电商主视觉。','保留商品关键细节，分别呈现干净主图、生活方式场景与材质特写。',[
  shot('清晰主图','商品完整呈现，背景干净，边缘和结构清楚。','stage',['product'],{shotSize:'全景',composition:'主体居中，四周留白'}),
  shot('生活场景','商品自然融入使用环境，避免遮挡外观和标识。','stage',['product'],{shotSize:'中景',composition:'环境简洁，商品仍是视觉中心'}),
  shot('材质细节','以近距离展示表面纹理、接口和工艺细节。','stage',['product'],{shotSize:'特写',composition:'突出材质细节与真实尺度'}),
 ],{video:false,entities:[['product','prop','商品','上传已批准的商品参考图，保持外形、材质、标识和颜色。'],['stage','scene','视觉背景','使用简洁的摄影背景与柔和光线，按每个镜头调整场景。']]}),
];

/** @type {[string,RegExp][]} */
const categoryRules=[
 ['海报与主视觉',/海报|主视觉/],
 ['商品广告',/产品|商品/],
 ['角色与场景设定',/角色一致|场景一致/],
 ['分镜与故事',/分镜|动画|故事|悉达多|对话/],
 ['短视频与镜头',/视频|镜头|短片|影视/],
];
const summaries={
 '竖屏短视频广告':'用三个竖屏镜头呈现商品亮相、使用和品牌收尾。',
 '商品海报与电商主图':'共用商品参考图，制作白底主图、生活场景和材质特写。',
 '单角色动画短片':'围绕单个角色设计连续镜头，建立动作与情绪变化。',
 '多角色对话动画':'用建立镜头和正反打组织对话场景。',
 '电影级故事分镜':'把短故事拆成有景别和情绪节奏的关键画面。',
 '3D 动画短片':'为风格化 3D 动画搭建角色、场景和镜头流程。',
 '产品广告短片':'从整体展示到材质特写，制作产品广告镜头。',
 '图生视频镜头制作':'添加图片参考，直接调整提示词并生成视频镜头。',
 '首尾帧视频制作（双参考近似）':'以两张普通参考图辅助视频过渡，精确首尾帧能力取决于模型。',
 '角色一致性批量出图':'通过角色设定节点复用描述，制作正面、侧面和表情参考。',
 '场景一致性批量出图':'复用空间设定，生成同一场景的不同观察方式。',
 '完整 AI 影视制作工作流':'从剧本、角色、场景到分镜、视频审核和时间线。',
 '悉达多：觉醒之路':'包含六个镜头的完整故事样例，可替换角色和场景设定。',
};
export const templates=originals.map(t=>({
 ...t,
 category:t.category??categoryRules.find(([,rule])=>rule.test(t.name))?.[0]??'短视频与镜头',
 summary:t.summary??summaries[t.name],
}));

// Only adapt built-in workflows. Imported and saved documents keep their original routing.
export function skillDocument(template,config){
 const doc=structuredClone(template.document);
 const vertical=template.name==='竖屏短视频广告';
 const portrait=vertical||template.name==='电影海报设计';
 for(const node of doc.nodes){
  if(!['image','video'].includes(node.type))continue;
  const cap=config.capabilities?.[node.type];
  if(cap&&config[node.type+'Model']&&(node.type!=='image'||config.configured)){
   delete node.provider;
   delete node.model;
   if(node.type==='image')node.size=portrait&&cap.sizes.some(s=>s.value==='1024x1536')?'1024x1536':'auto';
   if(vertical&&node.type==='video'&&cap.ratios.includes('9:16'))node.ratio='9:16';
  }else if(portrait)node.ratio='9:16';
 }
 return doc;
}

export function templateAvailability(template,muse,config=undefined){
 if(template.requiresFrames)return '仅用普通双参考和提示词，未确认支持首尾帧精确控制';
 if(config){
  const needed=skillDocument(template,config).nodes.filter(n=>n.provider==='muse').map(n=>n.model);
  if(!needed.length)return '';
  template={requires:[...new Set(needed)]};
 }
 if(!muse?.enabled||muse.online===false)return 'Muse 服务未就绪';
 const missing=template.requires.filter(id=>!muse.models?.some(model=>model.id===id));
 return missing.length?'缺少 '+missing.join('、'):'';
}
