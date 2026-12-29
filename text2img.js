/**
 * @author: kared
 * @create_date: 2025-05-10
 * @last_editors: 10000
 * @last_edit_time: 2025-08-29
 * @description: This Cloudflare Worker script handles image generation with R2 upload, rate limiting, and environment variables.
 */

// 导入 HTML 模板
import HTML from './index.html';

// --- 配置区域 ---

// 可用模型列表
const AVAILABLE_MODELS = [
  {
    id: 'flux-2-klein-4b',
    name: 'FLUX.2 [klein] 4B',
    description: '新一代文生图，质量最佳',
    key: '@cf/black-forest-labs/flux-2-klein-4b',
    requiresImage: false
  },
  {
  id: 'flux-2-klein-9b',
  name: 'FLUX.2 [klein] 9B',
  description: '精品模式，一天约7张',
  key: '@cf/black-forest-labs/flux-2-klein-9b',
  requiresImage: false
},
{
  id: 'flux-2-dev',
  name: 'FLUX.2 [dev]',
  description: '精品模式，一天约3张',
  key: '@cf/black-forest-labs/flux-2-dev',
  requiresImage: false
},
{
  id: 'leonardo-phoenix-1.0',
  name: 'Leonardo Phoenix 1.0',
  description: '精品模式，一天约4张',
  key: '@cf/leonardo/phoenix-1.0',
  requiresImage: false
},
{
  id: 'leonardo-lucid-origin',
  name: 'Leonardo Lucid Origin',
  description: '精品模式，一天约3张',
  key: '@cf/leonardo/lucid-origin',
  requiresImage: false
},
{
  id: 'flux-1-schnell',
  name: 'FLUX.1 [schnell]',
  description: '省额度备用，一天约170张',
  key: '@cf/black-forest-labs/flux-1-schnell',
  requiresImage: false
},
];

// 随机提示词列表
const RANDOM_PROMPTS = [
  '吉卜力动画风格，少女站在草原上望着远山，云朵蓬松 / Studio Ghibli style, a girl on a grassland looking at distant mountains, fluffy clouds',
  '皮克斯3D动画风格，可爱小机器人抱着一朵花 / Pixar 3D animation style, a cute little robot holding a flower',
  '盲盒手办风格，Q版小猫厨师端着蛋糕，纯色背景 / Blind box toy style, chibi cat chef holding a cake, solid color background',
  '新海诚风格，少年少女在天台看晚霞，云层绚烂 / Makoto Shinkai style, a boy and girl watching sunset on a rooftop, vivid clouds',
  '赛博朋克2077风格，霓虹城市夜景，雨中倒影 / Cyberpunk 2077 style, neon city night scene, reflections in the rain',
  '水彩插画风格，女孩撑伞走在开满鲜花的小巷 / Watercolor illustration style, a girl with umbrella walking in a flower-filled alley',
  '像素艺术风格，8-bit小镇夜景，灯火点点 / Pixel art style, 8-bit small town at night with glowing windows',
  '国潮插画风格，仙鹤与祥云，红金配色 / Chinese guochao illustration style, cranes and auspicious clouds, red and gold',
  '蒸汽朋克风格，齿轮与飞艇，维多利亚时代街道 / Steampunk style, gears and airships over a Victorian street',
  '极简扁平插画，山川湖泊日出，三色配色 / Minimalist flat illustration, mountains and lake at sunrise, three colors',
  '油画风格，向日葵花田与农舍，梵高笔触 / Oil painting style, sunflower field and farmhouse, Van Gogh brushstrokes',
  '日系动漫风格，JK少女在教室窗边，阳光洒落 / Anime style, a schoolgirl by the classroom window, sunlight streaming in',
  '3D渲染风格，透明玻璃质感的小动物，柔和光影 / 3D render style, a small glass animal with soft lighting',
  '复古海报风格，80年代跑车与棕榈树，日落渐变 / Retro poster style, 80s sports car and palm trees, sunset gradient',
  '治愈系插画，小熊在森林里野餐，蜂蜜罐和气球 / Healing illustration, a bear having a picnic in the forest with honey jar and balloons',
  '电影剧照风格，侦探站在雾气弥漫的伦敦街道 / Cinematic film still style, a detective on a foggy London street',
  '黏土定格动画风格，小企鹅在冰面上滑冰 / Claymation style, a little penguin ice skating',
  '浮世绘风格，海浪与富士山，葛饰北斋 / Ukiyo-e style, great wave and Mount Fuji, Hokusai',
  '低多边形风格，狐狸站在松林中，黄昏光线 / Low poly style, a fox in a pine forest at dusk',
  '梦幻星空风格，女孩坐在月亮上钓鱼，星星环绕 / Dreamy starry style, a girl sitting on the moon fishing, surrounded by stars',
];

// --- 新增：速率限制配置 ---
const RATE_LIMIT = {
  WINDOW_SECONDS: 60,
  MAX_REQUESTS: 10,
};

/**
 * 检查 IP 速率限制
 */
async function checkRateLimit(request, env) {
  if (!env.RATE_LIMITER_KV) {
    console.log("未绑定 RATE_LIMITER_KV，跳过速率限制。");
    return true;
  }
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const key = `rate-limit:${ip}`;
  const data = await env.RATE_LIMITER_KV.get(key, { type: 'json' }) || { count: 0, start: Date.now() };
  const now = Date.now();
  const elapsedSeconds = (now - data.start) / 1000;

  if (elapsedSeconds > RATE_LIMIT.WINDOW_SECONDS) {
    data.count = 0;
    data.start = now;
  }
  data.count++;
  await env.RATE_LIMITER_KV.put(key, JSON.stringify(data), {
    expirationTtl: RATE_LIMIT.WINDOW_SECONDS + 5
  });
  return data.count <= RATE_LIMIT.MAX_REQUESTS;
}

export default {
  async fetch(request, env) {
    const originalHost = request.headers.get("host");

    // CORS 响应头
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    try {
      const url = new URL(request.url);
      const path = url.pathname;
      
      // 从环境变量获取密码
      const passwords = (env.PASSWORDS || "").split(',').map(p => p.trim()).filter(Boolean);

      // 认证检查辅助
      const isAuthed = (req) => {
        if (passwords.length === 0) return true;
        const cookieHeader = req.headers.get('cookie') || '';
        const authedByCookie = /(?:^|;\s*)auth=1(?:;|$)/.test(cookieHeader);
        return authedByCookie;
      };

      if (path === '/api/models') {
        return new Response(JSON.stringify(AVAILABLE_MODELS), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      } else if (path === '/api/prompts') {
        return new Response(JSON.stringify(RANDOM_PROMPTS), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      } else if (path === '/api/config') {
        return new Response(JSON.stringify({ require_password: passwords.length > 0 }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      } else if (path === '/api/auth' && request.method === 'POST') {
        const data = await request.json().catch(() => ({}));
        const ok = passwords.length === 0 ? true : (data && typeof data.password === 'string' && passwords.includes(data.password));
        if (!ok) {
          return new Response(JSON.stringify({ error: '密码错误' }), {
            status: 403,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }
        const cookie = `auth=1; Path=/; Max-Age=${7 * 24 * 3600}; HttpOnly; SameSite=Lax; Secure`;
        return new Response(JSON.stringify({ success: true }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Set-Cookie': cookie }
        });
      
      // 上传到 R2
      } else if (path === '/api/upload' && request.method === 'POST') {
        if (!isAuthed(request)) {
          return new Response(JSON.stringify({ error: '需要认证才能上传' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' }});
        }
        if (!env.IMAGE_BUCKET) {
          return new Response(JSON.stringify({ error: '服务端未配置 R2 存储桶' }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }});
        }

        const key = `${crypto.randomUUID()}.png`;
        await env.IMAGE_BUCKET.put(key, request.body, {
          httpMetadata: { contentType: 'image/png' },
          customMetadata: { uploadedBy: request.headers.get('cf-connecting-ip') || 'unknown' },
          expirationTtl: 3600
        });
        return new Response(JSON.stringify({ success: true, key: key }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }});
      
      } else if (request.method === 'POST' && path === '/') {
        // 速率限制
        const allowed = await checkRateLimit(request, env);
        if (!allowed) {
          return new Response(JSON.stringify({ error: '请求过于频繁，请稍后再试。' }), {
            status: 429,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }

        const data = await request.json();
        
        // 认证
        if (passwords.length > 0 && !isAuthed(request)) {
          return new Response(JSON.stringify({ error: '需要正确的访问密码' }), {
            status: 403,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }
        
        if ('prompt' in data && 'model' in data) {
          const selectedModel = AVAILABLE_MODELS.find(m => m.id === data.model);
          if (!selectedModel) {
            return new Response(JSON.stringify({ error: '无效的模型' }), { 
              status: 400,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
          }
          
          const model = selectedModel.key;
          let inputs = {};
          
          // 从 R2 获取图片
          const getImageFromR2 = async (key, label) => {
            if (!env.IMAGE_BUCKET) {
              return { error: `服务端未配置 R2 存储桶` };
            }
            if (!key) {
              return { error: `缺少 ${label} 的文件 key` };
            }
            const object = await env.IMAGE_BUCKET.get(key);
            if (object === null) {
              return { error: `${label} (key: ${key}) 在 R2 中未找到，可能已过期或上传失败` };
            }
            const bytes = new Uint8Array(await object.arrayBuffer());
            return { bytes };
          };

          const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
          const sanitizeDimension = (val, def = 512) => {
            let v = typeof val === 'number' ? val : def;
            v = clamp(v, 256, 2048);
            v = Math.round(v / 64) * 64;
            return v;
          };
          
          // 输入参数处理
          if (data.model === 'flux-1-schnell') {
            let steps = data.num_steps || 6;
            if (steps >= 8) steps = 8;
            else if (steps <= 4) steps = 4;
            
            inputs = {
              prompt: data.prompt || 'cyberpunk cat',
              steps: steps
            };
          } else if (
            data.model === 'stable-diffusion-v1-5-img2img' ||
            data.model === 'stable-diffusion-v1-5-inpainting'
          ) {
            // 图生图 / 局部重绘：从 R2 获取图片
            if (!data.image_key) {
              return new Response(JSON.stringify({ error: '该模型需要上传输入图像' }), {
                status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
              });
            }

            const imageResult = await getImageFromR2(data.image_key, '输入图像');
            if (imageResult.error) {
              return new Response(JSON.stringify({ error: imageResult.error }), {
                status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
              });
            }

            let maskBytes = undefined;
            if (data.model === 'stable-diffusion-v1-5-inpainting') {
              if (!data.mask_key) {
                return new Response(JSON.stringify({ error: '该模型需要上传遮罩图像' }), {
                  status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
                });
              }
              const maskResult = await getImageFromR2(data.mask_key, '遮罩图像');
              if (maskResult.error) {
                return new Response(JSON.stringify({ error: maskResult.error }), {
                  status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
                });
              }
              maskBytes = maskResult.bytes;
            }

            inputs = {
              prompt: data.prompt || 'cyberpunk cat',
              negative_prompt: data.negative_prompt || '',
              height: sanitizeDimension(parseInt(data.height, 10) || 512, 512),
              width: sanitizeDimension(parseInt(data.width, 10) || 512, 512),
              num_steps: clamp(parseInt(data.num_steps, 10) || 20, 1, 50),
              strength: clamp(parseFloat(data.strength ?? 0.8), 0.0, 1.0),
              guidance: clamp(parseFloat(data.guidance ?? 7.5), 0.0, 30.0),
              seed: data.seed || parseInt((Math.random() * 1024 * 1024).toString(), 10),
              image: [...imageResult.bytes],
              ...(maskBytes ? { mask: [...maskBytes], mask_image: [...maskBytes] } : {})
            };
          } else {
            // 默认文生图（包括 SDXL）——修复点：移除 strength，并做尺寸限幅与对齐
            const isSDXL = data.model === 'stable-diffusion-xl-base-1.0';
            let height = sanitizeDimension(parseInt(data.height, 10) || 1024, 1024);
            let width = sanitizeDimension(parseInt(data.width, 10) || 1024, 1024);
            if (isSDXL) {
              height = Math.min(height, 1024);
              width = Math.min(width, 1024);
            }

inputs = {
  prompt: data.prompt || 'cyberpunk cat',
  negative_prompt: data.negative_prompt || 'blurry, low quality',
  height,
              width,
              num_steps: clamp(parseInt(data.num_steps, 10) || 20, 1, 50),
              guidance: clamp(parseFloat(data.guidance ?? 7.5), 0.0, 30.0),
              seed: data.seed || parseInt((Math.random() * 1024 * 1024).toString(), 10),
              // 注意：不在文生图里传 strength（仅 img2img/inpainting 使用）
            };
          }

          console.log(`使用模型 ${model} 生成图片，提示词: ${inputs.prompt.substring(0, 50)}...`);
          
          try {
            // 修复点：SDXL 并发限制提升至 8，与其他模型保持一致
            const hardMax = (data.model === 'stable-diffusion-xl-base-1.0') ? 8 : 8;
            const numOutputs = clamp(parseInt(data.num_outputs, 10) || 1, 1, hardMax);

            const generateOnce = async (seedOffset = 0) => {
              const localInputs = { ...inputs };
              if (typeof localInputs.seed === 'number') localInputs.seed = localInputs.seed + seedOffset;
              const t0 = Date.now();
              let res;
if (data.model === 'flux-2-klein-4b' || data.model === 'flux-2-klein-9b' || data.model === 'flux-2-dev') {
  const form = new FormData();
  form.append('prompt', localInputs.prompt);
  form.append('width', String(localInputs.width || 1024));
  form.append('height', String(localInputs.height || 1024));
  if (localInputs.seed) form.append('seed', String(localInputs.seed));
  const formResponse = new Response(form);
  res = await env.AI.run(model, {
    multipart: { body: formResponse.body, contentType: formResponse.headers.get('content-type') }
  });
} else {
  res = await env.AI.run(model, localInputs);
}
              const t1 = Date.now();
              return { res, seconds: (t1 - t0) / 1000 };
            };

            const bytesToBase64 = (bytes) => {
              let binary = '';
              const chunk = 0x8000;
              for (let i = 0; i < bytes.length; i += chunk) {
                const sub = bytes.subarray(i, i + chunk);
                binary += String.fromCharCode.apply(null, sub);
              }
              return btoa(binary);
            };

            if (numOutputs > 1) {
              const tasks = Array.from({ length: numOutputs }, (_, i) => generateOnce(i));
              const results = await Promise.all(tasks);
              const secondsAvg = results.reduce((s, r) => s + r.seconds, 0) / results.length;
              const images = [];
              for (const { res } of results) {
if (data.model === 'flux-1-schnell' || data.model === 'flux-2-klein-4b' || data.model === 'flux-2-klein-9b' || data.model === 'flux-2-dev' || data.model === 'leonardo-phoenix-1.0' || data.model === 'leonardo-lucid-origin') {
                  const json = typeof res === 'object' ? res : JSON.parse(res);
                  if (!json.image) throw new Error('从 FLUX 返回的响应无效: 缺少图像');
                  images.push(`data:image/png;base64,${json.image}`);
                } else {
                  let bytes;
                  if (res instanceof Uint8Array) bytes = res;
                  else if (res && typeof res === 'object' && typeof res.byteLength === 'number') bytes = new Uint8Array(res);
                  else bytes = new Uint8Array(await new Response(res).arrayBuffer());
                  images.push(`data:image/png;base64,${bytesToBase64(bytes)}`);
                }
              }
              return new Response(JSON.stringify({ images }), {
                headers: { ...corsHeaders, 'Content-Type': 'application/json', 'X-Used-Model': selectedModel.id, 'X-Server-Seconds': secondsAvg.toFixed(3) }
              });
            }

            const { res: response, seconds: serverSeconds } = await generateOnce(0);
  
if (data.model === 'flux-1-schnell' || data.model === 'flux-2-klein-4b' || data.model === 'flux-2-klein-9b' || data.model === 'flux-2-dev' || data.model === 'leonardo-phoenix-1.0' || data.model === 'leonardo-lucid-origin') {
              let jsonResponse = (typeof response === 'object') ? response : JSON.parse(response);
              if (!jsonResponse.image) {
                return new Response(JSON.stringify({ error: '无效响应格式', details: '响应中未找到图像数据' }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }});
              }
              const binaryString = atob(jsonResponse.image);
              const bytes = new Uint8Array(binaryString.length);
              for (let i = 0; i < binaryString.length; i++) {
                bytes[i] = binaryString.charCodeAt(i);
              }
              return new Response(bytes, {
                headers: { ...corsHeaders, 'content-type': 'image/png', 'X-Used-Model': selectedModel.id, ...(inputs.seed ? { 'X-Seed': String(inputs.seed) } : {}), 'X-Image-Bytes': String(bytes.length), 'X-Server-Seconds': serverSeconds.toFixed(3) }
              });
            } else {
              let imageByteSize = undefined;
              try {
                if (response && typeof response === 'object') {
                  if (response instanceof Uint8Array) imageByteSize = response.length;
                  if (typeof response.byteLength === 'number') imageByteSize = response.byteLength;
                }
              } catch (_) {}
              return new Response(response, {
                headers: { ...corsHeaders, 'content-type': 'image/png', 'X-Used-Model': selectedModel.id, ...(inputs.seed ? { 'X-Seed': String(inputs.seed) } : {}), ...(imageByteSize ? { 'X-Image-Bytes': String(imageByteSize) } : {}), 'X-Server-Seconds': serverSeconds.toFixed(3) }
              });
            }
          } catch (aiError) {
            console.error('AI 生成错误:', aiError);
const msg = aiError && (aiError.message || aiError.toString());
const details = msg && msg.includes('4006') ? '今日免费额度已用完（10000 token），明天早上 8 点恢复' : msg;
return new Response(JSON.stringify({ error: '图像生成失败', details, model: selectedModel.id }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }});          }
        } else {
          return new Response(JSON.stringify({ error: '缺少必要参数: prompt 或 model' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }
      } else if (path.endsWith('.html') || path === '/') {
        return new Response(HTML.replace(/{{host}}/g, originalHost), {
          status: 200,
          headers: { ...corsHeaders, "content-type": "text/html" }
        });
      } else {
        return new Response('Not Found', { status: 404 });
      }
    } catch (error) {
      console.error('Worker 错误:', error);
      return new Response(JSON.stringify({ error: '内部服务器错误', details: error.message }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }});
    }
  },
};
