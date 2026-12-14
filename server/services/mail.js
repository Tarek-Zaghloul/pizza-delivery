import nodemailer from 'nodemailer';
export async function sendMail(to,subject,html){
  const smtpHost=process.env.SMTP_HOST?.trim();
  const smtpPort=Number(process.env.SMTP_PORT||587);
  const smtpUser=process.env.SMTP_USER?.trim();
  const smtpPass=process.env.SMTP_PASS?.trim();
  const smtpConfigured=[smtpHost,smtpUser,smtpPass].every(value=>value&&!/^YOUR_/i.test(value))&&Number.isInteger(smtpPort)&&smtpPort>0&&smtpPort<=65535;
  if(!smtpConfigured){
    if(process.env.NODE_ENV==='production') throw new Error('SMTP is not configured.');
    const preview=html
      .replace(/<a\b[^>]*\bhref=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi,(_,quote,url,label)=>`${label} (${url})`)
      .replace(/<[^>]*>/g,' ')
      .replace(/\s+/g,' ')
      .trim();
    console.info(`[mail preview] ${subject} -> ${to}\n${preview}`); return;
  }
  const transporter=nodemailer.createTransport({host:smtpHost,port:smtpPort,secure:process.env.SMTP_SECURE==='true',auth:{user:smtpUser,pass:smtpPass}});
  const info=await transporter.sendMail({from:process.env.SMTP_FROM||smtpUser,to,subject,html});
  if(smtpHost==='smtp.ethereal.email'){
    const previewUrl=nodemailer.getTestMessageUrl(info);
    if(previewUrl) console.info(`[mail preview] ${subject} -> ${to}\n${previewUrl}`);
  }
}
