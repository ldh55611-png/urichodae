import { env } from 'cloudflare:workers';
import { db,bucket } from '../../service';
import { publicFilter } from '../../payment';
import { normalize } from '../../../model';
import { retentionOf } from '../../../retention';
// 카톡·문자 미리보기 카드용 사진(가로 1200×600, 2:1).
// 카톡 카드는 가로로 넓은 칸이라 세로 사진을 그대로 주면 가운데만 잘려 보여요.
// 그래서 같은 사진을 흐리게 깔고, 그 위 가운데에 사진 전체를 잘리지 않게 얹어 만듭니다.
// 이미 발행된 초대장도 주소로 바로 만들어지므로 따로 다시 발행할 필요가 없어요.
// 만들기 실패(무료 한도 초과 등)하면 예전처럼 원본 사진을 그대로 보냅니다.
const W=1200,H=600;
export async function GET(_req:Request,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  const row=await db().prepare('SELECT data,keep,purged FROM invitations WHERE id=? AND published=1'+publicFilter()).bind(id).first<{data:string;keep:string;purged:string}>();
  if(!row)return new Response('Not found',{status:404});
  const d=normalize(JSON.parse(row.data));
  const cover=d.hero[0]?.id;
  if(!cover||cover.startsWith('/')||retentionOf(d,row.keep,row.purged).expired)return new Response('Not found',{status:404});
  const object=await bucket().get(cover);
  if(!object)return new Response('Not found',{status:404});
  const bytes=await object.arrayBuffer();
  const mime=object.httpMetadata?.contentType||'image/jpeg';
  const stream=()=>new Response(bytes).body as ReadableStream<Uint8Array>;
  const headers={'Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'};
  try{
    if(!env.IMAGES)throw Error('images binding');
    const out=await env.IMAGES.input(stream())
      .transform({width:W,height:H,fit:'cover',blur:60,brightness:0.92})
      .draw(env.IMAGES.input(stream()).transform({width:W,height:H,fit:'contain'}))
      .output({format:'image/jpeg',quality:86});
    return new Response(out.image(),{headers:{...headers,'Content-Type':out.contentType()}});
  }catch(e){
    console.error('[미리보기 사진 만들기 실패]',e);
    return new Response(bytes,{headers:{...headers,'Content-Type':mime}});
  }
}
