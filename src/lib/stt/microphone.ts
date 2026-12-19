export interface MicrophoneOptions {
  onChunk: (chunk: Float32Array) => void;
  onNotice?: (message: string) => void;
}

interface MicHandle {
  stream: MediaStream;
  ctx: AudioContext;
}

const WORKLET_SOURCE = `class P extends AudioWorkletProcessor{constructor(){super();this.r=sampleRate/16000;this.t=0;this.p=0;this.q=0;this.o=[]}
process(i){const c=i[0][0];if(!c)return true;const r=this.r,n=c.length,x=new Float32Array(n);
for(let j=0;j<n;j++){const a=j>0?c[j-1]:this.p,b=c[j],d=j+1<n?c[j+1]:c[j];x[j]=r>=2?(a+b+d)/3:b}
let t=this.t;while(t<n-1){const k=Math.floor(t),f=t-k,a=k<0?this.q:x[k];this.o.push(a+(x[k+1]-a)*f);t+=r}
this.t=t-n;this.p=c[n-1];this.q=x[n-1];
if(this.o.length>=640){const o=Float32Array.from(this.o);this.o=[];this.port.postMessage(o,[o.buffer])}return true}}
registerProcessor("p",P)`;

const SILENCE_PEAK = 0.001;
const SILENCE_CHECK_SAMPLES = 2 * 16000;
const STILL_SILENT_SAMPLES = 3 * 16000;

function closeHandle(handle: MicHandle | null): void {
  if (!handle) return;
  for (const track of handle.stream.getTracks()) track.stop();
  void handle.ctx.close().catch(() => undefined);
}

async function openMic(raw: boolean, onChunk: (chunk: Float32Array) => void): Promise<MicHandle> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('مرورگر شما از ضبط میکروفون پشتیبانی نمی‌کند یا صفحه در محیط امن باز نشده است.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: raw ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : true,
  });

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContext();
    const moduleUrl = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }));
    try {
      await ctx.audioWorklet.addModule(moduleUrl);
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }

    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'p');
    node.port.onmessage = (event: MessageEvent<Float32Array>) => onChunk(event.data);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);

    if (ctx.state === 'suspended') await ctx.resume();
    return { stream, ctx };
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    if (ctx) void ctx.close().catch(() => undefined);
    throw error;
  }
}

export class MicrophoneCapture {
  private handle: MicHandle | null = null;
  private stopped = true;
  private session = 0;

  async start(options: MicrophoneOptions): Promise<void> {
    this.stopped = false;
    const session = ++this.session;
    const { onChunk, onNotice } = options;

    let raw = true;
    let peak = 0;
    let heard = 0;
    let stillSilentNotified = false;

    const handleChunk = (chunk: Float32Array): void => {
      if (this.stopped || session !== this.session) return;
      onChunk(chunk);

      for (const value of chunk) peak = Math.max(peak, Math.abs(value));
      heard += chunk.length;
      if (heard < SILENCE_CHECK_SAMPLES) return;

      if (raw && peak < SILENCE_PEAK) {
        raw = false;
        peak = 0;
        heard = 0;
        const previous = this.handle;
        this.handle = null;
        closeHandle(previous);
        void openMic(false, handleChunk)
          .then((next) => {
            if (this.stopped || session !== this.session) {
              closeHandle(next);
              return;
            }
            this.handle = next;
            onNotice?.('صدای خام میکروفون دریافت نشد؛ ضبط با پردازش پیش‌فرض مرورگر ادامه پیدا کرد.');
          })
          .catch(() => {
            if (this.stopped || session !== this.session) return;
            onNotice?.('ورودی میکروفون با پردازش مرورگر هم در دسترس نیست.');
          });
        return;
      }

      if (!raw && !stillSilentNotified && peak < SILENCE_PEAK && heard >= STILL_SILENT_SAMPLES) {
        stillSilentNotified = true;
        onNotice?.('صدای واضحی از میکروفون دریافت نمی‌شود؛ لطفاً قطع نبودن میکروفون و ورودی انتخاب‌شده را بررسی کنید.');
      }
    };

    const next = await openMic(true, handleChunk);
    if (this.stopped || session !== this.session) {
      closeHandle(next);
      return;
    }
    this.handle = next;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.session++;
    const handle = this.handle;
    this.handle = null;
    closeHandle(handle);
  }
}
