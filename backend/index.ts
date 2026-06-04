import express, { Request, Response } from 'express';
import cors from 'cors';
import { PrismaClient } from '@prisma/client';
import axios from 'axios';
import dotenv from 'dotenv';
import http from 'http';
import { Server } from 'socket.io';
import FormData from 'form-data';

dotenv.config();
const app = express();
const prisma = new PrismaClient();
const PORT = process.env.PORT || 5000;

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

app.use(cors());
app.use(express.json());

const TELEGRAM_URL = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;
const FB_API_VERSION = 'v21.0';

// --------------------------------------------------------
// ១. ប្រព័ន្ធ Keyword Routing (Telegram)
// --------------------------------------------------------
async function handleTelegramFlow(chatId: number, userMessage: string) {
  try {
    const nodes = await (prisma as any).node.findMany();

    const text = userMessage.trim().toLowerCase();
    const greetingWords = ['hi', 'hello', 'hey', 'សួស្តី', 'សួស្ដី', 'អាឡូ'];
    const imageWords = ['មើលរូប', 'សុំមើលរូប', 'រូបភាព'];
    const paymentWords = ['បង់លុយ', 'គិតលុយ', 'លេខកុង', 'aba'];

    const isGreeting = greetingWords.some(word => text.includes(word));
    const wantsImage = imageWords.some(word => text.includes(word));
    const wantsPayment = paymentWords.some(word => text.includes(word));

    if (wantsPayment) {
      await axios.post(`${TELEGRAM_URL}/sendMessage`, { chat_id: chatId, text: "🙏 ទំនាក់ទំនងទិញផ្ទាល់៖ https://t.me/cwgmarketing" });
      return;
    } 
    
    if (isGreeting) {
      const textNode = nodes.find((n: any) => n.type === 'customMessage');
      await axios.post(`${TELEGRAM_URL}/sendMessage`, { chat_id: chatId, text: textNode?.data?.text || "សួស្តីបង! តើមានអ្វីឱ្យខ្ញុំជួយ?" });
      return;
    }

    if (wantsImage) {
      const imageNode = nodes.find((n: any) => n.type === 'imageNode');
      if (imageNode?.data?.imageUrl) {
        await axios.post(`${TELEGRAM_URL}/sendPhoto`, { chat_id: chatId, photo: imageNode.data.imageUrl, caption: "រូបភាពផលិតផលបង" });
        return;
      }
    }

    // បើមិនចូលលក្ខខណ្ឌខាងលើ ឱ្យ AI ឆ្លើយ
    const aiResponse = await axios.post(`http://localhost:${PORT}/api/chat-ai`, { userMessage });
    await axios.post(`${TELEGRAM_URL}/sendMessage`, { chat_id: chatId, text: `🤖 ${aiResponse.data.reply}` });

  } catch (error: any) {
    console.error("Telegram Flow Error:", error.message);
  }
}

// --------------------------------------------------------
// ២. ប្រព័ន្ធ AI Search កម្រិតខ្ពស់ (Smart Pre-filtering)
// --------------------------------------------------------
app.post('/api/chat-ai', async (req: Request, res: Response) => {
  const { userMessage } = req.body;
  const apiKey = process.env.AI_API_KEY;

  try {
    const DOMAIN_URL = "https://cwgcomputer.com/"; 
    const lowerMessage = userMessage.toLowerCase();

    const brands = ['asus', 'acer', 'dell', 'hp', 'lenovo', 'msi', 'canon', 'epson', 'brother'];
    const cats = ['laptop', 'desktop', 'printer', 'monitor', 'keyboard', 'router'];
    
    let searchFilter = {}; 
    for (const word of [...brands, ...cats]) {
      if (lowerMessage.includes(word)) {
        searchFilter = { name: { contains: word } }; 
        break; 
      }
    }

    const products = await (prisma as any).featured_products.findMany({
      where: { stock_quantity: { gt: 0 }, is_active: true, ...searchFilter }, 
      select: { name: true, price: true, key_specifications: true, main_image_path: true },
      take: 15
    });

    const productCatalog = products.map((p: any) => `- ${p.name} | $${p.price} | Link: ${DOMAIN_URL}${p.main_image_path}`).join('\n');

    const specialOffers = await (prisma as any).special_offers.findMany({
      where: { status: true, ...searchFilter }, 
      select: { name: true, offer_price: true, original_price: true, image_url: true },
      take: 10
    });

    const specialCatalog = specialOffers.map((p: any) => `- ${p.name} | បញ្ចុះសល់: $${p.offer_price} | Link: ${DOMAIN_URL}${p.image_url}`).join('\n');

    const response = await axios.post(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        model: "llama-3.3-70b-versatile",
        messages: [
          { 
            role: "system", 
            content: `អ្នកគឺជាអ្នកលក់ CWG Computer។ ទិន្នន័យ៖\n${productCatalog}\n${specialCatalog}\nច្បាប់៖ ឆ្លើយខ្លីៗ ចំៗ និងភ្ជាប់ Link រូបភាពជានិច្ច។ បើរកមិនឃើញទំនិញក្នុងបញ្ជីទេ សូមប្រាប់ភ្ញៀវថាយើងអស់ស្តុក។` 
          },
          { role: "user", content: userMessage }
        ],
      },
      { headers: { 'Authorization': `Bearer ${apiKey}` } }
    );

    res.json({ reply: response.data.choices[0].message.content });
  } catch (error: any) {
    res.status(500).json({ reply: "AI កំពុងរវល់ សូមព្យាយាមម្តងទៀត!" });
  }
});

// --------------------------------------------------------
// ៣. Facebook Webhook (ទទួលសារ និងបាញ់សារតប)
// --------------------------------------------------------
app.get('/api/facebook', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === process.env.FACEBOOK_VERIFY_TOKEN) {
    console.log('✅ Facebook Webhook Verified!');
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
});

app.post('/api/facebook', async (req: Request, res: Response) => {
  const body = req.body;
  
  if (body.object === 'page') {
    body.entry.forEach(async (entry: any) => {
      const event = entry.messaging[0];
      const senderId = event.sender.id;

      if (event.message && event.message.text) {
        const text = event.message.text;
        console.log(`📩 ទទួលបានសារពី FB (${senderId}): ${text}`);
        
        io.emit('new_customer_message', {
          chatId: `FB_${senderId}`,
          name: "ភ្ញៀវ Facebook",
          text: text,
          time: new Date().toLocaleTimeString()
        });

        try {
          const aiRes = await axios.post(`http://localhost:${PORT}/api/chat-ai`, { userMessage: text });
          const FB_SEND_URL = `https://graph.facebook.com/${FB_API_VERSION}/me/messages?access_token=${process.env.FACEBOOK_PAGE_TOKEN}`;
          
          await axios.post(FB_SEND_URL, {
            recipient: { id: senderId },
            message: { text: `🤖 ${aiRes.data.reply}` }
          });
        } catch (err) {
          console.error("FB AI Reply Error:", err);
        }
      }
    });
    res.status(200).send('EVENT_RECEIVED');
  } else {
    res.sendStatus(404);
  }
});

// --------------------------------------------------------
// ៤. Telegram Webhook (អក្សរ, រូបភាព, និងការចុចប៊ូតុង)
// --------------------------------------------------------
app.post('/api/telegram', async (req: Request, res: Response) => {
  try {
    const { message, callback_query } = req.body;

    // 🌟 ៤.១ ករណីភ្ញៀវចុចប៊ូតុង (Inline Keyboard)
    if (callback_query) {
      const chatId = callback_query.message.chat.id;
      const buttonData = callback_query.data; 
      const guestName = callback_query.from.first_name || "ភ្ញៀវ";

      console.log(`🔘 ភ្ញៀវ ${guestName} បានចុចប៊ូតុង: ${buttonData}`);

      // លុបសញ្ញា Loading លើប៊ូតុង
      await axios.post(`${TELEGRAM_URL}/answerCallbackQuery`, { callback_query_id: callback_query.id });

      // បាញ់សញ្ញាចូល Website Inbox 
      io.emit('new_customer_message', {
        chatId: chatId,
        name: guestName,
        text: `👉 [បានចុចប៊ូតុង]: ${buttonData}`,
        time: new Date().toLocaleTimeString()
      });

      // លក្ខខណ្ឌតបអូតូពេលចុចប៊ូតុង
      if (buttonData === 'order_now') {
        await axios.post(`${TELEGRAM_URL}/sendMessage`, { 
          chat_id: chatId, 
          text: "🎉 អរគុណសម្រាប់ការចាប់អារម្មណ៍! សូមទម្លាក់លេខទូរស័ព្ទ និងទីតាំងបច្ចុប្បន្នរបស់បង។" 
        });
      } else if (buttonData === 'ask_info') {
        await axios.post(`${TELEGRAM_URL}/sendMessage`, { 
          chat_id: chatId, 
          text: "💡 តើបងចង់សួរព័ត៌មានលម្អិតពីចំណុចណាដែរ?" 
        });
      }
      return res.status(200).send('OK');
    }

    // 🌟 ៤.២ ករណីភ្ញៀវផ្ញើសារអក្សរ ឬរូបភាព
    if (message) {
      const guestName = message.from?.first_name || "ភ្ញៀវ";
      const chatId = message.chat?.id;
      let msgText = message.text || "";
      let imageUrl = "";

      if (message.photo && message.photo.length > 0) {
        msgText = message.caption || "បានផ្ញើរូបភាព"; 
        const fileId = message.photo[message.photo.length - 1].file_id;
        const fileRes = await axios.get(`${TELEGRAM_URL}/getFile?file_id=${fileId}`);
        imageUrl = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${fileRes.data.result.file_path}`;
      }

      if (msgText || imageUrl) {
        io.emit('new_customer_message', {
          chatId: chatId,
          name: guestName,
          text: msgText,
          imageUrl: imageUrl,
          time: new Date().toLocaleTimeString()
        });

        // 🛠 តេស្តមុខងារចេញកាត និងប៊ូតុង (Interactive Message)
        if (msgText === 'ប៊ូតុង' || msgText === '/menu') {
          await axios.post(`${TELEGRAM_URL}/sendPhoto`, {
            chat_id: chatId,
            photo: "https://cwgcomputer.com/storage/products/March2024/GZ6n5aYk8C9R3t2H7Vw4.jpg", // រូបភាពឧទាហរណ៍
            caption: "Dell Laptop DC1625I (Core 5 - 120U)\nកំពុងបញ្ចុះតម្លៃពិសេសសល់ត្រឹមតែ $555.00 ប៉ុណ្ណោះ!",
            reply_markup: {
              inline_keyboard: [
                [{ text: "🛒 កុម្ម៉ង់ទិញឥឡូវនេះ", callback_data: "order_now" }],
                [{ text: "ℹ️ សួរព័ត៌មានបន្ថែម", callback_data: "ask_info" }]
              ]
            }
          });
          return res.status(200).send('OK');
        }

        if (!imageUrl) {
          await handleTelegramFlow(chatId, msgText);
        }
      }
    }
    res.status(200).send('OK');
  } catch (error) {
    console.error("Telegram Webhook Error:", error);
    res.status(200).send('OK');
  }
});

// --------------------------------------------------------
// ៥. API សម្រាប់អ្នកលក់តបសារពី Website (Support FB & TG)
// --------------------------------------------------------
app.post('/api/admin-reply', async (req: Request, res: Response) => {
  const { chatId, text, imageBase64 } = req.body;
  try {
    if (String(chatId).startsWith('FB_')) {
      const fbId = String(chatId).replace('FB_', '');
      const FB_SEND_URL = `https://graph.facebook.com/${FB_API_VERSION}/me/messages?access_token=${process.env.FACEBOOK_PAGE_TOKEN}`;
      await axios.post(FB_SEND_URL, { recipient: { id: fbId }, message: { text: text } });
    } else {
      if (imageBase64) {
        const form = new FormData();
        form.append('chat_id', chatId);
        const buffer = Buffer.from(imageBase64.split(',')[1], 'base64');
        form.append('photo', buffer, { filename: 'reply.png' });
        if (text) form.append('caption', text);
        await axios.post(`${TELEGRAM_URL}/sendPhoto`, form, { headers: form.getHeaders() });
      } else {
        await axios.post(`${TELEGRAM_URL}/sendMessage`, { chat_id: chatId, text: text });
      }
    }
    res.json({ success: true });
  } catch (err) { 
    console.error("Admin Reply Error:", err);
    res.status(500).send("Error sending reply"); 
  }
});

// --------------------------------------------------------
// ៦. Workflow API (សម្រាប់ Save/Load ផ្ទាំង React Flow)
// --------------------------------------------------------
app.get('/api/workflow', async (req: Request, res: Response) => {
  try {
    const nodes = await (prisma as any).node.findMany();
    const edges = await (prisma as any).edge.findMany();
    res.json({ nodes, edges });
  } catch (error) {
    res.status(500).json({ error: "Cannot fetch workflow" });
  }
});

app.post('/api/workflow', async (req: Request, res: Response) => {
  const { nodes, edges } = req.body;
  try {
    await prisma.$transaction([
      (prisma as any).edge.deleteMany(),
      (prisma as any).node.deleteMany(),
      (prisma as any).node.createMany({ data: nodes.map((n: any) => ({ id: n.id, type: n.type, position: n.position, data: n.data })) }),
      (prisma as any).edge.createMany({ data: edges.map((e: any) => ({ id: e.id, source: e.source, target: e.target })) }),
    ]);
    res.json({ message: 'រក្សាទុកជោគជ័យ!' });
  } catch (error) {
    res.status(500).json({ error: "Save error" });
  }
});

server.listen(PORT, () => {
  console.log(`-----------------------------------------`);
  console.log(`🚀 Backend is running on port: ${PORT}`);
  console.log(`✅ Fully Integrated: Omnichannel + AI + Buttons`);
  console.log(`-----------------------------------------`);
});