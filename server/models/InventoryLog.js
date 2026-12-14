import mongoose from 'mongoose';
const schema=new mongoose.Schema({inventory:{type:mongoose.Schema.Types.ObjectId,ref:'Inventory',required:true},previousQuantity:{type:Number,required:true},newQuantity:{type:Number,required:true},admin:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},reason:String},{timestamps:true});
export default mongoose.model('InventoryLog',schema);
