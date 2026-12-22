const names='ابدأ|عزبة النخل|الجمعية|المطرية|ضريبة الدخل|محطة رمسيس|الزيتون|حظك|العباسية|شبرا|القسم / زيارة|إمبابة|شركة الكهرباء|منيب|بولاق الدكرور|محطة سيدي جابر|حلوان|الجمعية|مصر الجديدة|المعادي|استراحة|الدقي|حظك|المهندسين|العجوزة|محطة مصر|مدينة نصر|الزمالك|شركة المياه|الإسكندرية|روح القسم|العبور|٦ أكتوبر|الجمعية|الشيخ زايد|مترو الأنفاق|حظك|التجمع الخامس|رسوم خدمة|شرم الشيخ'.split('|');
const prices=[0,60,0,60,200,200,100,0,100,120,0,140,150,140,160,200,180,0,180,200,0,220,0,220,240,200,260,260,150,280,0,300,300,0,320,200,0,350,100,400];
const groups=[[1,3],[6,8,9],[11,13,14],[16,18,19],[21,23,24],[26,27,29],[31,32,34],[37,39],[5,15,25,35],[12,28]];
const colors=['#ad6849','#68ccf1','#ed89bb','#fe9838','#ec555a','#ebc844','#35b884','#466adc','#4e6671','#854ac4'];
const special={0:'start',2:'fund',4:'tax',7:'luck',10:'visit',17:'fund',20:'rest',22:'luck',30:'lock',33:'fund',36:'luck',38:'tax'};
const stages=['أرض','جراج','بيت','عمارة','برج','فندق فاخر'];
// Thousands of EGP. Even amounts keep all sell-back and ranking values integral.
const board=names.map((name,i)=>{
  const group=groups.findIndex(g=>g.includes(i)), price=prices[i];
  const type=special[i] || (group===8?'rail':group===9?'utility':'land');
  const rates=type==='land'?[8,19,34,52,78,110].map(x=>Math.round(price*x/100)):
    type==='rail'?[30,55,85,120]:type==='utility'?[6,12]:[];
  const costs=type==='land'?[20,26,32,40,50].map(p=>2*Math.round(price*p/200)):[];
  return {name,i,price,type,group,color:colors[group]||'#c49c55',rates,
    costs,stages:type==='land'?stages:[],setRent:type==='land'?Math.ceil(rates[0]*1.5):0,loan:price/2,release:Math.ceil(price*55/100)};
});
module.exports={board,groups};
