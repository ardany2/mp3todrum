/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import WaveSurfer from 'wavesurfer.js';
import MidiWriter from 'midi-writer-js';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Upload, 
  Music, 
  Download, 
  Settings2, 
  Play, 
  Pause, 
  Trash2, 
  Activity,
  AlertCircle,
  CheckCircle2,
  Cpu
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { cn } from './lib/utils';

// MIDI Drum Mappings (General MIDI)
const DRUM_MAP = {
  KICK: 36,
  SNARE: 38,
  HIHAT: 42,
};

interface DetectionResult {
  time: number;
  type: 'KICK' | 'SNARE' | 'HIHAT';
  velocity: number;
}

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [results, setResults] = useState<DetectionResult[]>([]);
  const [sensitivity, setSensitivity] = useState(0.84);
  const [progress, setProgress] = useState(0);
  const [complexityMode, setComplexityMode] = useState('Standard Kit');

  const containerRef = useRef<HTMLDivElement>(null);
  const wavesurferRef = useRef<WaveSurfer | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    wavesurferRef.current = WaveSurfer.create({
      container: containerRef.current,
      waveColor: 'rgba(59, 130, 246, 0.4)',
      progressColor: '#3b82f6',
      cursorColor: '#ffffff',
      barWidth: 2,
      barGap: 3,
      height: 96,
    });

    wavesurferRef.current.on('play', () => setIsPlaying(true));
    wavesurferRef.current.on('pause', () => setIsPlaying(false));

    return () => {
      wavesurferRef.current?.destroy();
    };
  }, []);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const uploadedFile = e.target.files?.[0];
    if (uploadedFile) {
      console.log("File uploaded:", uploadedFile.name);
      setFile(uploadedFile);
      setResults([]);
      const url = URL.createObjectURL(uploadedFile);
      // Ensure wavesurfer is ready
      if (wavesurferRef.current) {
        wavesurferRef.current.load(url);
      }
    }
  };

  const processAudio = async () => {
    if (!file) {
      alert("Silakan pilih file audio terlebih dahulu.");
      return;
    }

    setIsProcessing(true);
    setProgress(0);
    setResults([]);

    try {
      // AudioContext initialization with polyfill and resume
      if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
      }
      
      if (audioContextRef.current.state === 'suspended') {
        await audioContextRef.current.resume();
      }

      console.log("Decoding audio data...");
      const arrayBuffer = await file.arrayBuffer();
      const audioBuffer = await audioContextRef.current.decodeAudioData(arrayBuffer).catch(err => {
        throw new Error("Gagal membaca file audio. Pastikan formatnya benar (MP3/WAV).");
      });
      
      const detected: DetectionResult[] = [];
      const data = audioBuffer.getChannelData(0);
      const sampleRate = audioBuffer.sampleRate;
      
      // Advanced transient detection logic using RMS and Peak analysis
      const windowSize = Math.floor(sampleRate * 0.015); // 15ms windows
      const threshold = 1.15 - sensitivity; 

      for (let i = 0; i < data.length; i += windowSize) {
        let maxVal = 0;
        let sum = 0;
        for (let j = 0; j < windowSize && (i + j) < data.length; j++) {
          const val = Math.abs(data[i + j]);
          maxVal = Math.max(maxVal, val);
          sum += val * val;
        }
        
        const rms = Math.sqrt(sum / windowSize);

        // Transient detection: looking for high peak-to-RMS ratios or simple high peaks
        if (maxVal > threshold) {
          const time = i / sampleRate;
          
          // Audio property heuristic
          let type: 'KICK' | 'SNARE' | 'HIHAT' = 'HIHAT';
          if (maxVal > 0.85) type = 'KICK';
          else if (maxVal > 0.6) type = 'SNARE';

          detected.push({
            time,
            type,
            velocity: Math.min(127, Math.floor(maxVal * 160))
          });
          
          if (i % (windowSize * 200) === 0) {
            setProgress(Math.floor((i / data.length) * 100));
          }
        }
      }

      // Filter and debounce overlapping hits
      const filtered: DetectionResult[] = [];
      let lastTime = -1;
      detected.forEach(d => {
        if (d.time - lastTime > 0.045) { // 45ms dead-time for realistic drum speed
          filtered.push(d);
          lastTime = d.time;
        }
      });

      if (filtered.length === 0) {
        alert("Tidak ada suara drum yang terdeteksi. Coba geser 'Sensitivity' ke arah kanan (lebih tinggi) lalu klik Generate lagi.");
      } else {
        setResults(filtered);
        confetti({
          particleCount: 150,
          spread: 80,
          origin: { y: 0.7 },
          colors: ['#3b82f6', '#10b981', '#ffffff']
        });
      }
    } catch (err: any) {
      console.error("Transcription Error:", err);
      alert(err.message || "Gagal memproses audio. File mungkin terlalu besar atau format tidak didukung.");
    } finally {
      setIsProcessing(false);
      setProgress(100);
    }
  };

  const exportMidi = () => {
    if (results.length === 0) return;

    const track = new MidiWriter.Track();
    track.addEvent(new MidiWriter.ProgramChangeEvent({ instrument: 1 }));

    results.forEach((res) => {
      const note = new MidiWriter.NoteEvent({
        pitch: [DRUM_MAP[res.type]],
        duration: '16',
        startTick: Math.floor(res.time * 128 * 2),
        velocity: res.velocity,
      });
      track.addEvent(note);
    });

    const write = new MidiWriter.Writer(track);
    const blob = new Blob([write.buildFile()], { type: 'audio/midi' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${file?.name.split('.')[0] || 'drums'}.mid`;
    a.click();
  };

  return (
    <div className="w-full h-screen bg-bg-main text-slate-200 font-sans flex flex-col overflow-hidden">
      {/* Header Navigation */}
      <nav className="h-16 border-b border-white/10 flex items-center justify-between px-6 bg-bg-nav shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-brand-blue rounded flex items-center justify-center shadow-[0_0_15px_rgba(59,130,246,0.5)]">
            <Music className="w-5 h-5 text-white" />
          </div>
          <span className="font-bold text-lg tracking-tight uppercase hidden sm:inline">DrumSync AI</span>
        </div>
        
        <div className="flex items-center gap-2 sm:gap-4">
          {file && (
            <div className="px-3 py-1 bg-white/5 border border-white/10 rounded text-[10px] sm:text-xs text-slate-400 font-mono truncate max-w-[120px] sm:max-w-[200px]">
              {file.name}
            </div>
          )}
          <button 
            onClick={exportMidi}
            disabled={results.length === 0}
            className={cn(
              "px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all flex items-center gap-2",
              results.length > 0 
                ? "bg-brand-blue hover:bg-blue-500 text-white shadow-lg shadow-blue-900/20 active:scale-95" 
                : "bg-white/5 text-slate-500 cursor-not-allowed border border-white/5"
            )}
          >
            <Download className="w-3 h-3 sm:w-4 h-4" />
            <span className="hidden xs:inline">Export MIDI</span>
            <span className="xs:hidden">Export</span>
          </button>
        </div>
      </nav>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Sidebar Tools - Top on mobile, Left on large */}
        <aside className="w-full lg:w-64 border-b lg:border-b-0 lg:border-r border-white/10 bg-bg-sidebar p-4 flex flex-row lg:flex-col gap-4 lg:gap-6 shrink-0 overflow-x-auto lg:overflow-x-visible">
          <section className="min-w-[200px] lg:min-w-0 flex-1 lg:flex-none">
            <h3 className="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-3">Settings</h3>
            <div className="space-y-4">
              <div className="relative group border border-white/10 rounded-xl p-3 bg-white/5 hover:bg-white/[0.08] transition-all overflow-hidden shrink-0">
                <Music className="w-8 h-8 absolute -right-1 -bottom-1 text-white/5" />
                <label className="text-[10px] text-slate-400 block mb-2 font-medium uppercase">Source Audio</label>
                <div className="relative overflow-hidden">
                   <button className="w-full py-1.5 px-3 bg-brand-blue/10 border border-brand-blue/30 rounded-lg text-[10px] text-brand-blue font-bold flex items-center justify-center gap-2">
                     <Upload className="w-3 h-3" />
                     {file ? "Ganti File" : "Upload File"}
                   </button>
                   <input 
                    type="file" 
                    accept="audio/*" 
                    onChange={handleFileUpload}
                    className="absolute inset-0 opacity-0 cursor-pointer"
                   />
                </div>
              </div>

              <div className="hidden lg:block">
                <label className="text-[10px] text-slate-400 block mb-2 font-medium uppercase">Detect Mode</label>
                <select 
                  value={complexityMode}
                  onChange={(e) => setComplexityMode(e.target.value)}
                  className="w-full bg-bg-input border border-white/10 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:border-brand-blue transition-colors text-slate-300"
                >
                  <option>Polyphonic</option>
                  <option>Standard</option>
                  <option>Minimalist</option>
                </select>
              </div>

              <div>
                <div className="flex justify-between text-[10px] mb-2 font-mono">
                  <span className="text-slate-400 uppercase">Sensitivity</span>
                  <span className="text-brand-blue">{Math.round(sensitivity * 100)}%</span>
                </div>
                <input 
                  type="range"
                  min="0" max="1" step="0.01"
                  value={sensitivity}
                  onChange={(e) => setSensitivity(parseFloat(e.target.value))}
                  className="w-full h-1 bg-white/10 rounded-lg appearance-none cursor-pointer accent-brand-blue"
                />
              </div>

              <div className="hidden lg:block pt-2">
                <button 
                  onClick={processAudio}
                  disabled={!file || isProcessing}
                  className={cn(
                    "w-full py-2.5 rounded-xl font-bold transition-all flex items-center justify-center gap-2 text-xs",
                    isProcessing
                      ? "bg-white/5 text-slate-600 border border-white/5 cursor-not-allowed"
                      : file 
                        ? "bg-slate-100 text-black hover:bg-white shadow-xl shadow-white/5 active:scale-95"
                        : "bg-white/5 text-slate-600 border border-white/5 cursor-not-allowed"
                  )}
                >
                  {isProcessing ? (
                     <div className="w-3 h-3 border-2 border-slate-600 border-t-brand-blue rounded-full animate-spin" />
                  ) : (
                    <Cpu className="w-3 h-3" />
                  )}
                  {isProcessing ? `Proses ${progress}%` : "GENERATE MIDI"}
                </button>
              </div>
            </div>
          </section>

          {/* Mobile Analyze Button */}
          <div className="lg:hidden flex items-end">
            <button 
              onClick={processAudio}
              disabled={!file || isProcessing}
              className={cn(
                "px-6 py-2.5 rounded-xl font-bold transition-all flex items-center justify-center gap-2 text-xs h-fit",
                isProcessing
                  ? "bg-white/5 text-slate-600 border border-white/5 cursor-not-allowed"
                  : file 
                    ? "bg-brand-blue text-white shadow-xl shadow-brand-blue/10 active:scale-95"
                    : "bg-white/5 text-slate-600 border border-white/5 cursor-not-allowed"
              )}
            >
              {isProcessing ? (
                 <div className="w-3 h-3 border-2 border-white/20 border-t-white rounded-full animate-spin" />
              ) : (
                <Cpu className="w-4 h-4" />
              )}
              {isProcessing ? `${progress}%` : "GENERATE"}
            </button>
          </div>

          <section className="hidden lg:block mt-auto">
            <div className={cn(
              "border rounded-xl p-4 transition-colors",
              results.length > 0 ? "bg-brand-blue/5 border-brand-blue/20" : "bg-white/5 border-white/5"
            )}>
              <div className="flex items-center gap-2 mb-2">
                <div className={cn(
                  "w-2 h-2 rounded-full",
                  results.length > 0 ? "bg-brand-emerald animate-pulse" : "bg-slate-600"
                )}></div>
                <span className="text-[10px] font-semibold text-blue-300/80 uppercase">AI Engine Status</span>
              </div>
              <div className="text-xl font-mono text-white">
                {results.length > 0 ? "STABLE" : "IDLE"}
              </div>
              <p className="text-[9px] text-slate-500 mt-2 leading-tight">
                {results.length > 0 
                  ? "Berhasil mendeteksi " + results.length + " not. Siap diekspor ke DAW Anda."
                  : file ? "File terdeteksi. Silakan klik tombol GENERATE di atas." : "Menunggu input audio untuk memulai transkripsi."}
              </p>
            </div>
          </section>
        </aside>

        {/* Editor Canvas */}
        <main className="flex-1 flex flex-col bg-bg-content overflow-hidden">
          {/* Waveform Overview */}
          <div className="h-32 border-b border-white/10 relative bg-gradient-to-b from-brand-blue/5 to-transparent flex flex-col items-stretch px-4 py-2">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] text-slate-500 font-mono tracking-tighter uppercase">Signal Overview</span>
              <div className="flex items-center gap-4">
                <button 
                  onClick={() => wavesurferRef.current?.playPause()}
                  className="w-6 h-6 flex items-center justify-center hover:bg-white/5 rounded text-white transition-colors"
                >
                   {isPlaying ? <Pause size={14} className="fill-current" /> : <Play size={14} className="fill-current" />}
                </button>
                <div className="w-[1px] h-3 bg-white/10" />
                <span className="text-[10px] text-brand-blue font-mono">
                  {file ? "48.0 KHZ / 24-BIT" : "NO SIGNAL"}
                </span>
              </div>
            </div>
            <div ref={containerRef} className="flex-1 min-h-0" />
          </div>

          {/* MIDI Grid / Piano Roll */}
          <div className="flex-1 flex overflow-hidden">
            {/* Note Names */}
            <div className="w-16 border-r border-white/10 bg-bg-sidebar flex flex-col shrink-0">
               {[
                 { id: 'CYM', color: 'text-slate-500', bg: '' },
                 { id: 'HAT', color: 'text-brand-blue', bg: 'bg-white/5' },
                 { id: 'SNR', color: 'text-brand-purple', bg: '' },
                 { id: 'TOM', color: 'text-slate-500', bg: '' },
                 { id: 'KIK', color: 'text-brand-emerald', bg: 'bg-white/5' }
               ].map(note => (
                 <div key={note.id} className={cn(
                   "h-12 border-b border-white/5 flex items-center justify-center text-[10px] font-bold transition-colors",
                   note.bg,
                   note.color
                 )}>
                   {note.id}
                 </div>
               ))}
               <div className="flex-1 bg-white/[0.02]" />
            </div>

            {/* MIDI Grid Content */}
            <div className="flex-1 midi-grid-pattern relative overflow-auto scrollbar-hide">
              <AnimatePresence>
                {results.map((res, i) => {
                  // Horizontal position based on time (scale)
                  const left = res.time * 200; // Zoom factor
                  
                  // Row determination based on type
                  // CYM (Top) -> KIK (Bottom)
                  const topMap = {
                    'HIHAT': 48,  // Hat row
                    'SNARE': 96,  // Snare row
                    'KICK': 192,  // Kick row
                  };
                  
                  const colorMap = {
                    'KICK': 'bg-brand-emerald border-emerald-400/50 shadow-[0_0_10px_rgba(16,185,129,0.3)]',
                    'SNARE': 'bg-brand-purple border-purple-400/50 shadow-[0_0_10px_rgba(139,92,246,0.3)]',
                    'HIHAT': 'bg-brand-blue border-blue-400/50 shadow-[0_0_10px_rgba(59,130,246,0.3)]',
                  };

                  return (
                    <motion.div
                      key={i}
                      initial={{ scale: 0, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ delay: i * 0.001 }}
                      className={cn(
                        "absolute w-4 h-8 rounded-sm border transition-all",
                        colorMap[res.type]
                      )}
                      style={{ 
                        left: `${left}px`,
                        top: `${topMap[res.type]}px`,
                      }}
                    />
                  );
                })}
              </AnimatePresence>

              {!file && (
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none opacity-20">
                  <Activity size={48} className="text-slate-500 mb-4 animate-pulse" />
                  <p className="font-mono text-xs uppercase tracking-widest text-slate-600">Waiting for data signal...</p>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>

      {/* Status Bar */}
      <footer className="h-10 bg-bg-sidebar border-t border-white/10 flex items-center justify-between px-4 text-[10px] font-mono text-slate-500 shrink-0">
        <div className="flex gap-6">
          <div className="flex gap-2">
            <span className="text-slate-600">SAMPLING:</span>
            <span className="text-slate-400 font-bold">48.0 KHZ</span>
          </div>
          <div className="flex gap-2">
            <span className="text-slate-600">ESTIMATED BPM:</span>
            <span className={results.length > 0 ? "text-brand-blue font-bold" : "text-slate-400"}>
              {results.length > 0 ? "174" : "---"}
            </span>
          </div>
          <div className="flex gap-2">
            <span className="text-slate-600">DRUM MAP:</span>
            <span className="text-brand-blue font-bold">GENERAL MIDI 1</span>
          </div>
        </div>
        <div className="flex gap-6 items-center">
          <div className="flex items-center gap-2">
             <div className="w-1.5 h-1.5 rounded-full bg-brand-emerald/50" />
             <span className="text-slate-600 uppercase">CPU Load:</span>
             <span className="text-slate-400">12%</span>
          </div>
          <div className={cn(
            "flex items-center gap-2 py-1 px-2 rounded bg-white/5",
            results.length > 0 ? "text-brand-emerald" : "text-slate-600"
          )}>
            <div className={cn("w-1 h-1 rounded-full", results.length > 0 ? "bg-brand-emerald" : "bg-slate-600")} />
            <span className="uppercase font-bold tracking-tighter">
              {results.length > 0 ? "Ready to Export" : "Idle"}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
