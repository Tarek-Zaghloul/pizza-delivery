import dns from 'node:dns';
dns.setServers(['1.1.1.1', '8.8.8.8']);
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import http from 'node:http';
import { Server } from 'socket.io';
import Razorpay from 'razorpay';
import cron from 'node-cron';
import multer from 'multer';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendMail } from './services/mail.js';
import connectDB from './config/db.js';
import User from './models/User.js';
import Pizza from './models/Pizza.js';
import Inventory from './models/Inventory.js';
import Order from './models/Order.js';
import Token from './models/Token.js';
import InventoryLog from './models/InventoryLog.js';
import NotificationRecipient from './models/NotificationRecipient.js';

const app = express(); const server = http.createServer(app);
const frontend = process.env.FRONTEND_URL || 'http://localhost:5173';
const allowedOrigins = new Set([frontend,...(process.env.NODE_ENV==='production'?[]:['http://localhost:5173','http://127.0.0.1:5173'])]);
const originCheck = (origin,callback) => callback(null,!origin||allowedOrigins.has(origin));
const io = new Server(server, { cors: { origin: originCheck, credentials: true, methods: ['GET','POST','PATCH'] } });
app.use(helmet()); app.use(cors({ origin: originCheck, credentials: true, methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'], allowedHeaders: ['Content-Type','Authorization'] })); app.use(express.json({ limit: '20kb' }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }));
const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
const tokenHash = token => crypto.createHash('sha256').update(token).digest('hex');
const makeToken = user => jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '1d' });
const auth = asyncRoute(async (req,res,next) => { const value=req.headers.authorization||''; if(!value.startsWith('Bearer ')) return res.status(401).json({error:'Please log in.'}); try { const payload=jwt.verify(value.slice(7),process.env.JWT_SECRET); const user=await User.findById(payload.sub).select('name email role emailVerified'); if(!user) throw new Error(); req.user=user; next(); } catch { res.status(401).json({error:'Session expired. Please log in again.'}); } });
const admin = (req,res,next) => req.user?.role === 'admin' ? next() : res.status(403).json({error:'Administrator access required.'});
const mailLink = (path,token) => `${frontend}${path}?token=${encodeURIComponent(token)}`;
const createOneTimeToken = async (user,type) => { const raw=crypto.randomBytes(32).toString('hex'); await Token.create({ user:user._id, type, tokenHash:tokenHash(raw), expiresAt:new Date(Date.now()+60*60*1000) }); return raw; };
const createEmailVerificationToken = async user => { const raw=crypto.randomBytes(32).toString('hex'); user.emailVerificationTokenHash=tokenHash(raw); user.emailVerificationExpiresAt=new Date(Date.now()+60*60*1000); await user.save(); return raw; };
const sendEmailVerification = async user => { const token=await createEmailVerificationToken(user); await Token.deleteMany({user:user._id,type:'verify'}); await sendMail(user.email,'Verify your Forno account',`<p>Welcome ${escapeHtml(user.name)}!</p><p><a href="${mailLink('/verify-email',token)}">Verify your email</a></p><p>This link expires in one hour. If you did not create this account, you can ignore this message.</p>`); };
const createRecipientVerificationToken = async recipient => { const raw=crypto.randomBytes(32).toString('hex'); recipient.verificationTokenHash=tokenHash(raw); recipient.verificationExpiresAt=new Date(Date.now()+60*60*1000); await recipient.save(); return raw; };
const escapeHtml = value => String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const sendRecipientVerification = async recipient => { const token=await createRecipientVerificationToken(recipient); const link=mailLink('/verify-notification',token); await sendMail(recipient.email,'Verify low-stock notifications',`<p>Confirm that you want to receive low-stock alerts for Pizza House.</p><p><a href="${link}">Verify this email address</a></p><p>This link expires in one hour. If you did not request alerts, you can ignore this message.</p>`); };
const amount = n => Math.round(n*100)/100;
const isWholeQuantity = value => (typeof value==='number'||(typeof value==='string'&&value.trim()!==''))&&Number.isSafeInteger(Number(value))&&Number(value)>=0&&Number(value)<=1000000;
const getCustomization = async input => {
  if(!input||typeof input!=='object'||Array.isArray(input)) throw Object.assign(new Error('Provide valid order details.'),{status:400});
  if(input.vegetableIds!==undefined&&!Array.isArray(input.vegetableIds)) throw Object.assign(new Error('Vegetables must be sent as a list.'),{status:400});
  const vegetableIds=input.vegetableIds||[]; if(vegetableIds.length>7) throw Object.assign(new Error('Choose up to seven vegetables.'),{status:400});
  const ids=[input.baseId,input.sauceId,input.cheeseId,...vegetableIds].filter(Boolean);
  if(!input.baseId||!input.sauceId||!input.cheeseId||ids.length<3) throw Object.assign(new Error('Choose a base, sauce, cheese and valid vegetables.'),{status:400});
  const unique=[...new Set(ids)]; if(unique.length!==ids.length) throw Object.assign(new Error('An ingredient was selected more than once.'),{status:400});
  const items=await Inventory.find({_id:{$in:unique},active:true}); const byId=new Map(items.map(x=>[String(x._id),x]));
  const base=byId.get(input.baseId), sauce=byId.get(input.sauceId), cheese=byId.get(input.cheeseId), vegetables=vegetableIds.map(id=>byId.get(id));
  if(!base||base.category!=='base'||!sauce||sauce.category!=='sauce'||!cheese||cheese.category!=='cheese'||vegetables.some(x=>!x||x.category!=='vegetable')) throw Object.assign(new Error('One or more selected ingredients are unavailable.'),{status:400});
  const shortage=[base,sauce,cheese,...vegetables].filter(x=>x.quantity<1); if(shortage.length) throw Object.assign(new Error(`Out of stock: ${shortage.map(x=>x.name).join(', ')}`),{status:409,ingredients:shortage.map(x=>x.name)});
  return {base,sauce,cheese,vegetables,price:{base:base.priceAdjustment,sauce:sauce.priceAdjustment,cheese:cheese.priceAdjustment,vegetables:vegetables.map(x=>({name:x.name,price:x.priceAdjustment})),subtotal:amount(base.priceAdjustment+sauce.priceAdjustment+cheese.priceAdjustment+vegetables.reduce((n,x)=>n+x.priceAdjustment,0))}};
};
const snapshotOrder = async (user,body) => {
  if(!body||typeof body!=='object'||Array.isArray(body)) throw Object.assign(new Error('Provide valid order details.'),{status:400});
  const pizza=await Pizza.findOne({_id:body.pizzaId,available:true}); if(!pizza) throw Object.assign(new Error('That pizza is unavailable.'),{status:409});
  const qty=body.quantity===undefined?1:body.quantity; if(typeof qty!=='number'||!Number.isInteger(qty)||qty<1||qty>10) throw Object.assign(new Error('Quantity must be a whole number between 1 and 10.'),{status:400});
  const c=await getCustomization(body); const unit=amount(pizza.basePrice+c.price.subtotal); const total=amount(unit*qty);
  return {user:user._id,pizza:pizza._id,pizzaName:pizza.name,customization:{base:{id:c.base._id,name:c.base.name},sauce:{id:c.sauce._id,name:c.sauce.name},cheese:{id:c.cheese._id,name:c.cheese.name},vegetables:c.vegetables.map(x=>({id:x._id,name:x.name}))},quantity:qty,priceBreakdown:{pizza:pizza.basePrice,...c.price,unitTotal:unit,total},total,paymentStatus:'pending',paymentProvider:'razorpay',status:'Payment Pending',requirements:[c.base._id,c.sauce._id,c.cheese._id,...c.vegetables.map(x=>x._id)].map(String)};
};

app.get('/api/health',(req,res)=>res.json({ok:true,database:mongoose.connection.readyState===1?'connected':'disconnected'}));
app.post('/api/auth/register',asyncRoute(async(req,res)=>{const {name,email,password,confirmPassword}=req.body; const normalizedEmail=String(email||'').trim().toLowerCase(); if(!name?.trim()||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail))return res.status(400).json({error:'Enter your name and a valid email.'}); if(!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).{10,}$/.test(password||''))return res.status(400).json({error:'Password must be 10+ characters with upper/lowercase, a number and symbol.'}); if(password!==confirmPassword)return res.status(400).json({error:'Passwords do not match.'}); if(await User.exists({email:normalizedEmail}))return res.status(409).json({error:'An account with this email already exists.'}); const user=await User.create({name:name.trim(),email:normalizedEmail,password:await bcrypt.hash(password,12)}); await sendEmailVerification(user); res.status(201).json({message:'Account created. Check your email to verify it before logging in.'});}));
app.post('/api/auth/resend-verification',asyncRoute(async(req,res)=>{const email=String(req.body?.email||'').trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return res.status(400).json({error:'Enter a valid email address.'});const user=await User.findOne({email});if(!user||user.emailVerified||user.role!=='customer')return res.json({message:'If an unverified customer account exists, a fresh verification link has been sent.'});await sendEmailVerification(user);res.json({message:'A fresh verification link has been sent. Check your inbox.'});}));
app.post('/api/auth/verify-email',asyncRoute(async(req,res)=>{const hash=tokenHash(req.body?.token||'');let user=await User.findOne({emailVerificationTokenHash:hash,emailVerificationExpiresAt:{$gt:new Date()}}).select('+emailVerificationTokenHash +emailVerificationExpiresAt');if(user){user.emailVerified=true;user.emailVerificationTokenHash=undefined;user.emailVerificationExpiresAt=undefined;await user.save();}else{const legacy=await Token.findOne({tokenHash:hash,type:'verify',expiresAt:{$gt:new Date()}});if(legacy)user=await User.findByIdAndUpdate(legacy.user,{emailVerified:true},{new:true});}if(!user)return res.status(400).json({error:'Verification link is invalid or expired. Request a fresh link from the login page.'});await Token.deleteMany({user:user._id,type:'verify'});sendMail(user.email,'Your Forno email is verified',`<p>Hi ${escapeHtml(user.name)},</p><p>Your email address has been verified and your Forno account is ready to use.</p><p><a href="${frontend}/dashboard">Continue to Forno</a></p>`).catch(e=>console.error('Verified-email notice failed:',e.message));res.json({message:'Email verified. You are now logged in.',token:makeToken(user),user:{id:user.id,name:user.name,email:user.email,role:user.role}});}));
app.post('/api/notifications/verify-email',asyncRoute(async(req,res)=>{const hash=tokenHash(req.body?.token||'');const recipient=await NotificationRecipient.findOne({verificationTokenHash:hash,verificationExpiresAt:{$gt:new Date()}}).select('+verificationTokenHash +verificationExpiresAt');if(!recipient)return res.status(400).json({error:'Verification link is invalid or expired. Ask an administrator to resend it.'});recipient.active=true;recipient.verifiedAt=new Date();recipient.verificationTokenHash=undefined;recipient.verificationExpiresAt=undefined;await recipient.save();await Inventory.updateMany({active:true},{$set:{lowStockNotified:false}});res.json({message:'Email verified. Low-stock alerts are now active.'});}));
const login=asyncRoute(async(req,res)=>{const user=await User.findOne({email:String(req.body.email||'').trim().toLowerCase()}); if(!user||!(await bcrypt.compare(req.body.password||'',user.password)))return res.status(401).json({error:'Email or password is incorrect.'}); if(!user.emailVerified&&user.role==='customer')return res.status(403).json({error:'Verify your email before logging in.',code:'EMAIL_NOT_VERIFIED'}); if(req.path.includes('admin')&&user.role!=='admin')return res.status(403).json({error:'Administrator access required.'}); if(!req.path.includes('admin')&&user.role!=='customer')return res.status(403).json({error:'Use the administrator login.'}); res.json({token:makeToken(user),user:{id:user.id,name:user.name,email:user.email,role:user.role}});});
app.post('/api/auth/login',login); app.post('/api/auth/admin/login',login);
app.post('/api/auth/forgot-password',asyncRoute(async(req,res)=>{const user=await User.findOne({email:(req.body.email||'').toLowerCase()}); if(user){await Token.deleteMany({user:user._id,type:'reset'}); const token=await createOneTimeToken(user,'reset'); await sendMail(user.email,'Reset your password',`<p><a href="${mailLink('/reset-password',token)}">Reset password</a>. This link expires in one hour.</p>`);} res.json({message:'If an account exists for that email, a reset link has been sent.'});}));
app.post('/api/auth/reset-password',asyncRoute(async(req,res)=>{const t=await Token.findOne({tokenHash:tokenHash(req.body.token||''),type:'reset',expiresAt:{$gt:new Date()}}); if(!t)return res.status(400).json({error:'Reset link is invalid or expired.'}); const p=req.body.password||''; if(!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).{10,}$/.test(p))return res.status(400).json({error:'Password must be 10+ characters with upper/lowercase, a number and symbol.'}); await User.findByIdAndUpdate(t.user,{password:await bcrypt.hash(p,12)}); await Token.deleteMany({user:t.user,type:'reset'}); res.json({message:'Password updated. Please log in.'});}));
app.get('/api/auth/me',auth,(req,res)=>res.json({user:req.user}));
app.get('/api/pizzas',asyncRoute(async(req,res)=>res.json(await Pizza.find({available:true}).select('-__v')))); app.get('/api/inventory/options',asyncRoute(async(req,res)=>res.json(await Inventory.find({active:true}).select('name category description priceAdjustment quantity').sort({category:1,name:1}))));
const hasRazorpayKeys=()=>{const id=process.env.RAZORPAY_KEY_ID||'',sec=process.env.RAZORPAY_KEY_SECRET||'';return /^rzp_(test|live)_[A-Za-z0-9]{6,}$/.test(id)&&!/your/i.test(id)&&!/your/i.test(sec)&&!/^rzp_(test|live)_X+$/i.test(id)&&sec.length>0&&!/^YOUR_/i.test(sec)};
// PAYMENT_MODE=demo -> simulated payments (no Razorpay needed); PAYMENT_MODE=razorpay -> real Razorpay test checkout.
// If unset: Razorpay when keys are present, otherwise demo (never implicitly demo in production).
const paymentMode=()=>{const m=(process.env.PAYMENT_MODE||'').toLowerCase();if(m==='demo')return 'demo';if(m==='razorpay')return hasRazorpayKeys()?'razorpay':'unconfigured';if(hasRazorpayKeys())return 'razorpay';return process.env.NODE_ENV==='production'?'unconfigured':'demo'};
app.post('/api/orders/quote',auth,asyncRoute(async(req,res)=>{const s=await snapshotOrder(req.user,req.body); delete s.requirements; res.json(s);}));
app.post('/api/orders/checkout',auth,asyncRoute(async(req,res)=>{const mode=paymentMode();if(mode==='unconfigured')return res.status(503).json({error:'Payments are not configured. Set Razorpay test keys or PAYMENT_MODE=demo.'}); const order=await snapshotOrder(req.user,req.body); const shortage=await Inventory.find({_id:{$in:order.requirements},active:true,quantity:{$lt:order.quantity}});if(shortage.length)throw Object.assign(new Error(`Not enough stock for: ${shortage.map(x=>x.name).join(', ')}`),{status:409}); if(mode==='demo'){order.razorpayOrderId=`demo_order_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;order.paymentProvider='demo';const savedDemo=await Order.create(order);return res.status(201).json({orderId:savedDemo.id,razorpayOrderId:order.razorpayOrderId,amount:Math.round(order.total*100),currency:'INR',key:'demo',description:savedDemo.pizzaName,demo:true});} const rp=new Razorpay({key_id:process.env.RAZORPAY_KEY_ID,key_secret:process.env.RAZORPAY_KEY_SECRET}); const payment=await rp.orders.create({amount:Math.round(order.total*100),currency:'INR',receipt:`pizza_${Date.now()}`,notes:{userId:String(req.user._id)}}); order.razorpayOrderId=payment.id; const saved=await Order.create(order); res.status(201).json({orderId:saved.id,razorpayOrderId:payment.id,amount:payment.amount,currency:payment.currency,key:process.env.RAZORPAY_KEY_ID,description:saved.pizzaName});}));
app.post('/api/orders/verify-payment',auth,asyncRoute(async(req,res)=>{const {orderId,razorpay_order_id,razorpay_payment_id,razorpay_signature}=req.body; const order=await Order.findOne({_id:orderId,user:req.user._id}); if(!order||order.razorpayOrderId!==razorpay_order_id)return res.status(404).json({error:'Payment order not found.'}); if(order.paymentProvider==='demo'&&paymentMode()!=='demo')return res.status(400).json({error:'Demo payments are disabled.'}); if(order.paymentProvider!=='demo'){const expected=crypto.createHmac('sha256',process.env.RAZORPAY_KEY_SECRET||'').update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex'); const received=Buffer.from(razorpay_signature||''); const expectedBytes=Buffer.from(expected); if(received.length!==expectedBytes.length||!crypto.timingSafeEqual(expectedBytes,received))return res.status(400).json({error:'Payment signature verification failed.'});}
  const session=await mongoose.startSession(); try { await session.withTransaction(async()=>{const current=await Order.findById(orderId).session(session); if(current.paymentStatus==='paid')return; const qty=current.quantity; for(const id of current.requirements){const item=await Inventory.findOneAndUpdate({_id:id,active:true,quantity:{$gte:qty}},{$inc:{quantity:-qty}},{returnDocument:'after',session}); if(!item)throw Object.assign(new Error('An ingredient became unavailable before confirmation. No inventory was changed.'),{status:409}); await InventoryLog.create([{inventory:item._id,previousQuantity:item.quantity+qty,newQuantity:item.quantity,admin:req.user._id,reason:`Order ${current.id} fulfillment (-${qty} ${item.unit})`}],{session});} current.paymentStatus='paid';current.status='Order Received';current.razorpayPaymentId=razorpay_payment_id;current.updatedAt=new Date();await current.save({session});}); } finally {await session.endSession();} const confirmed=await Order.findById(orderId).select('-requirements').populate('user','name email'); io.to(`user:${req.user.id}`).emit('order:update',confirmed); res.json({message:'Payment verified and order confirmed.',order:confirmed});}));
app.post('/api/orders/failed',auth,asyncRoute(async(req,res)=>{const order=await Order.findOne({_id:req.body.orderId,user:req.user._id,paymentStatus:'pending'});if(order){order.paymentStatus='failed';order.status='Payment Pending';await order.save();}res.json({message:'Payment was not completed. No inventory was changed.'});}));
app.get('/api/orders',auth,asyncRoute(async(req,res)=>res.json(await Order.find({user:req.user._id,paymentStatus:'paid'}).select('-requirements').sort({createdAt:-1})))); app.get('/api/orders/:id',auth,asyncRoute(async(req,res)=>{const q={_id:req.params.id}; if(req.user.role!=='admin')q.user=req.user._id; const o=await Order.findOne(q).select('-requirements').populate('user','name email'); if(!o)return res.status(404).json({error:'Order not found.'});res.json(o);}));
app.get('/api/admin/summary',auth,admin,asyncRoute(async(req,res)=>{const [orders,inventory,total]=await Promise.all([Order.aggregate([{$match:{paymentStatus:'paid'}},{$group:{_id:'$status',count:{$sum:1}}}]),Inventory.find({active:true}),Order.find({paymentStatus:'paid'}).sort({createdAt:-1}).limit(8).populate('user','name email')]);res.json({orders:Object.fromEntries(orders.map(x=>[x._id,x.count])),lowStock:inventory.filter(i=>i.quantity<=i.lowStockThreshold),inventoryCount:inventory.length,recentOrders:total});}));
// ---------- Pizza image uploads (admin) ----------
// Files are stored on local disk in server/uploads/pizzas and served from /uploads.
// To move to cloud storage later (e.g. Cloudinary), only the helpers in this block change.
const httpError = (status,message) => Object.assign(new Error(message),{status});
const uploadsRoot = path.join(path.dirname(fileURLToPath(import.meta.url)),'uploads');
const pizzaUploadDir = path.join(uploadsRoot,'pizzas');
fs.mkdirSync(pizzaUploadDir,{recursive:true});
const IMAGE_TYPES = {'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp'};
const upload = multer({
  // Random filename + extension from the verified mime type: the client's filename is never used.
  storage: multer.diskStorage({destination:(req,file,cb)=>cb(null,pizzaUploadDir),filename:(req,file,cb)=>cb(null,`${crypto.randomUUID()}${IMAGE_TYPES[file.mimetype]}`)}),
  fileFilter: (req,file,cb) => IMAGE_TYPES[file.mimetype] ? cb(null,true) : cb(httpError(400,'Upload a JPG, PNG or WebP image.')),
  limits: {fileSize:3*1024*1024,files:1}
});
const pizzaImage = (req,res,next) => upload.single('image')(req,res,err => {
  if(!err) return next();
  if(err instanceof multer.MulterError) return next(httpError(400,err.code==='LIMIT_FILE_SIZE'?'That image is too large. Keep it under 3 MB.':'Could not read the uploaded image.'));
  next(err);
});
// The mime type comes from the client, so also check the file's real signature.
const hasImageSignature = async file => {
  const handle = await fsp.open(file.path,'r');
  try {
    const b = Buffer.alloc(12); await handle.read(b,0,12,0);
    return (b[0]===0xFF&&b[1]===0xD8&&b[2]===0xFF) || b.subarray(0,4).equals(Buffer.from([0x89,0x50,0x4E,0x47])) || (b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP');
  } finally { await handle.close(); }
};
const discardUpload = file => file ? fsp.unlink(file.path).catch(()=>{}) : Promise.resolve();
const removeLocalImage = url => typeof url==='string'&&url.startsWith('/uploads/pizzas/') ? fsp.unlink(path.join(pizzaUploadDir,path.basename(url))).catch(()=>{}) : Promise.resolve();
const readPizzaFields = body => {
  const name=String(body.name||'').trim(), description=String(body.description||'').trim(), basePrice=Number(body.basePrice);
  if(name.length<2||name.length>60) throw httpError(400,'Name must be 2 to 60 characters.');
  if(description.length<5||description.length>300) throw httpError(400,'Description must be 5 to 300 characters.');
  if(!Number.isFinite(basePrice)||basePrice<=0||basePrice>10000) throw httpError(400,'Enter a price greater than 0.');
  return {name,description,basePrice:amount(basePrice),available:body.available!=='false'};
};
app.use('/uploads',(req,res,next)=>{res.setHeader('Cross-Origin-Resource-Policy','cross-origin');next();},express.static(uploadsRoot,{maxAge:'7d',index:false}));

app.get('/api/admin/pizzas',auth,admin,asyncRoute(async(req,res)=>res.json(await Pizza.find().sort({createdAt:-1}).select('-__v'))));
app.post('/api/admin/pizzas',auth,admin,pizzaImage,asyncRoute(async(req,res)=>{
  try {
    if(!req.file) throw httpError(400,'Choose an image for this pizza.');
    if(!(await hasImageSignature(req.file))) throw httpError(400,'That file is not a valid JPG, PNG or WebP image.');
    const pizza = await Pizza.create({...readPizzaFields(req.body),image:`/uploads/pizzas/${req.file.filename}`});
    res.status(201).json(pizza);
  } catch(e) { await discardUpload(req.file); throw e; }
}));
app.put('/api/admin/pizzas/:id',auth,admin,pizzaImage,asyncRoute(async(req,res)=>{
  let saved=false;
  try {
    const pizza = mongoose.isValidObjectId(req.params.id) ? await Pizza.findById(req.params.id) : null;
    if(!pizza) throw httpError(404,'Pizza not found.');
    const fields = readPizzaFields(req.body); let oldImage;
    if(req.file){
      if(!(await hasImageSignature(req.file))) throw httpError(400,'That file is not a valid JPG, PNG or WebP image.');
      oldImage=pizza.image; pizza.image=`/uploads/pizzas/${req.file.filename}`;
    }
    Object.assign(pizza,fields); await pizza.save(); saved=true;
    if(oldImage) await removeLocalImage(oldImage);
    res.json(pizza);
  } catch(e) { if(!saved) await discardUpload(req.file); throw e; }
}));
app.delete('/api/admin/pizzas/:id',auth,admin,asyncRoute(async(req,res)=>{
  const pizza = mongoose.isValidObjectId(req.params.id) ? await Pizza.findById(req.params.id) : null;
  if(!pizza) return res.status(404).json({error:'Pizza not found.'});
  if(await Order.exists({pizza:pizza._id})) return res.status(409).json({error:'This pizza has past orders, so it can\u2019t be deleted. Mark it unavailable instead.'});
  await pizza.deleteOne(); await removeLocalImage(pizza.image);
  res.json({message:'Pizza deleted.'});
}));
app.get('/api/admin/inventory',auth,admin,asyncRoute(async(req,res)=>res.json(await Inventory.find().sort({category:1,name:1}))));
app.patch('/api/admin/inventory/:id',auth,admin,asyncRoute(async(req,res)=>{
  if(!req.body||typeof req.body!=='object'||Array.isArray(req.body))return res.status(400).json({error:'Provide valid inventory update details.'});
  const {action,quantity,threshold,reason='Manual adjustment'}=req.body;
  if(action==='threshold'){
    if(!isWholeQuantity(threshold))return res.status(400).json({error:'Threshold must be a whole number between 0 and 1,000,000.'});const n=Number(threshold);
    const item=await Inventory.findByIdAndUpdate(req.params.id,{$set:{lowStockThreshold:n,lowStockNotified:false}},{returnDocument:'after'});
    return item?res.json(item):res.status(404).json({error:'Inventory item not found.'});
  }
  if(!isWholeQuantity(quantity))return res.status(400).json({error:'Quantity must be a whole number between 0 and 1,000,000.'});const n=Number(quantity);
  const session=await mongoose.startSession();let updated;
  try{await session.withTransaction(async()=>{
    const item=await Inventory.findById(req.params.id).session(session);if(!item)throw httpError(404,'Inventory item not found.');
    const previous=item.quantity;if(action==='add')item.quantity+=n;else if(action==='remove'){if(n>item.quantity)throw httpError(400,'Cannot remove more stock than is available.');item.quantity-=n;}else if(action==='set')item.quantity=n;else throw httpError(400,'Choose add, remove, set or threshold.');if(item.quantity>1000000)throw httpError(400,'Inventory cannot exceed 1,000,000 units.');
    if(item.quantity>=item.lowStockThreshold)item.lowStockNotified=false;
    await item.save({session});await InventoryLog.create([{inventory:item._id,previousQuantity:previous,newQuantity:item.quantity,admin:req.user._id,reason:`${reason} (${item.quantity-previous>=0?'+':''}${item.quantity-previous})`}],{session});updated=item;
  });}finally{await session.endSession();}
  res.json(updated);
}));
app.get('/api/admin/orders',auth,admin,asyncRoute(async(req,res)=>{const filter={paymentStatus:'paid'};if(req.query.status)filter.status=req.query.status;if(req.query.search){const s=String(req.query.search).slice(0,100);const users=await User.find({$or:[{name:{$regex:s,$options:'i'}},{email:{$regex:s,$options:'i'}}]}).select('_id');filter.$or=[{pizzaName:{$regex:s,$options:'i'}},{user:{$in:users.map(u=>u._id)}}];}res.json(await Order.find(filter).populate('user','name email').select('-requirements').sort({createdAt:-1}));}));
app.patch('/api/admin/orders/:id/status',auth,admin,asyncRoute(async(req,res)=>{const valid=['Order Received','In Kitchen','Sent to Delivery','Delivered'];if(!valid.includes(req.body.status))return res.status(400).json({error:'Invalid order status.'});const o=await Order.findOneAndUpdate({_id:req.params.id,paymentStatus:'paid'},{$set:{status:req.body.status}},{returnDocument:'after'}).populate('user','name email').select('-requirements');if(!o)return res.status(404).json({error:'Paid order not found.'});io.to(`user:${o.user.id}`).emit('order:update',o);res.json(o);}));
io.use((socket,next)=>{try{const p=jwt.verify(socket.handshake.auth?.token,process.env.JWT_SECRET);socket.userId=p.sub;next();}catch{next(new Error('Unauthorized'));}});io.on('connection',socket=>socket.join(`user:${socket.userId}`));
const startLowStockChecks = () => cron.schedule('*/15 * * * *',async()=>{try{const low=await Inventory.find({active:true,$expr:{$lt:['$quantity','$lowStockThreshold']}});for(const item of low){if(item.lowStockNotified)continue;const recipients=await NotificationRecipient.find({active:true,verifiedAt:{$ne:null}}).select('email');if(!recipients.length)continue;for(const recipient of recipients)await sendMail(recipient.email,`Low stock: ${item.name}`,`<p>${escapeHtml(item.name)} (${escapeHtml(item.category)}) has ${item.quantity} ${escapeHtml(item.unit)}; threshold ${item.lowStockThreshold}. Please restock.</p>`);item.lowStockNotified=true;await item.save();}}catch(e){console.error('Low stock check failed:',e.message);}});
app.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  console.error(err);
  if(err.code===11000)return res.status(409).json({error:'A record with those details already exists.'});
  if(err.name==='ValidationError')return res.status(400).json({error:'The submitted data is invalid.',details:Object.values(err.errors).map(item=>item.message)});
  if(err.name==='CastError')return res.status(400).json({error:'A supplied identifier or value is invalid.'});
  const status=Number.isInteger(err.status)&&err.status>=400&&err.status<600?err.status:500;
  res.status(status).json({error:status===500?'Something went wrong. Please try again.':err.message,...(err.ingredients?{ingredients:err.ingredients}:{})});
});
process.on('unhandledRejection',reason=>{console.error('Unhandled promise rejection:',reason);});
const start=async()=>{if(!process.env.JWT_SECRET){console.error('JWT_SECRET is required.');process.exit(1);}await connectDB();startLowStockChecks();server.listen(process.env.PORT||5000,()=>console.log(`API listening on ${process.env.PORT||5000} (payment mode: ${paymentMode()})`));};
start();