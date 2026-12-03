/* Shared presentation-only Dhaka clock for Telegram Bot and Mini App. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.EHTime=api;
})(typeof window!=='undefined'?window:globalThis,function(){
 'use strict';
 const TZ='Asia/Dhaka';
 const dateOnly=/^\d{4}-\d{2}-\d{2}$/;
 const timeParts=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',numberingSystem:'latn'});
 const dateFormatters=new Map();
 function parse(value){
  if(value==null||value==='')return null;
  const raw=typeof value==='string'?value.trim():value;
  const input=typeof raw==='string'&&dateOnly.test(raw)?raw+'T12:00:00+06:00':typeof raw==='string'&&/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(raw)?raw.replace(' ','T')+'+06:00':raw;
  const d=new Date(input);
  return Number.isFinite(d.getTime())?d:null;
 }
 function clock(d,seconds){
  const parts=Object.fromEntries(timeParts.formatToParts(d).map(p=>[p.type,p.value]));
  const h=Number(parts.hour)%24;
  return String(h%12||12).padStart(2,'0')+':'+parts.minute+(seconds?':'+parts.second:'')+' '+(h<12?'AM':'PM');
 }
 function formatDhakaTime(value,{seconds=false,missing='—'}={}){
  const d=parse(value);return d?clock(d,seconds):missing;
 }
 function formatDhakaDateTime(value,{month='short',year=true,seconds=false,separator=' · ',missing='—'}={}){
  const d=parse(value);if(!d)return missing;
  const key=month+'|'+year;
  if(!dateFormatters.has(key))dateFormatters.set(key,new Intl.DateTimeFormat('en-GB',{timeZone:TZ,day:'2-digit',month,...(year?{year:'numeric'}:{})}));
  const date=dateFormatters.get(key).format(d);
  return typeof value==='string'&&dateOnly.test(value.trim())?date:date+separator+clock(d,seconds);
 }
 return Object.freeze({formatDhakaTime,formatDhakaDateTime});
});
