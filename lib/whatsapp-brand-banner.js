"use strict";
const path=require("node:path");
const sharp=require("sharp");
// Render the actual existing brand asset, not text dependent on container fonts.
async function renderBanner(){
 const bg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="480" viewBox="0 0 960 480"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#0b121a"/><stop offset="1" stop-color="#16433e"/></linearGradient><pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#62dfc2" opacity=".07"/></pattern></defs><rect width="960" height="480" fill="url(#g)"/><rect width="960" height="480" fill="url(#grid)"/><circle cx="920" cy="42" r="220" fill="none" stroke="#62dfc2" opacity=".16" stroke-width="2"/><circle cx="920" cy="42" r="175" fill="none" stroke="#62dfc2" opacity=".16" stroke-width="2"/><rect x="24" y="24" width="912" height="432" rx="28" fill="none" stroke="#62dfc2" opacity=".25"/><path d="M52 410h96M812 70h96" stroke="#62dfc2" stroke-width="4" stroke-linecap="round"/></svg>');
 const logo=await sharp(path.join(__dirname,"..","eh-logo.png")).resize(820,386,{fit:"inside"}).png().toBuffer();
 return sharp(bg).composite([{input:logo,gravity:"centre"}]).png().toBuffer();
}
module.exports={renderBanner};
