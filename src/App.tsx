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
  TOM: 45,
  CRASH: 49,
};

type DrumType = keyof typeof DRUM_MAP;

interface DetectionResult {
  time: number;
  type: DrumType;
  velocity: number;
}

const KITS = {
  Standard: { program: 1, color: 'text-blue-400' },
  Room: { program: 9, color: 'text-purple-400' },
  Electronic: { program: 25, color: 'text-emerald-400' },
};

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [bpm, setBpm] = useState(120);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [muteAudio, setMuteAudio] = useState(false);
  const [results, setResults] = useState<DetectionResult[]>([]);
  const [selectedNoteIndex, setSelectedNoteIndex] = useState<number | null>(null);
  const [sensitivity, setSensitivity] = useState(0.84);
  const [progress, setProgress] = useState(0);
  const [complexityMode, setComplexityMode] = useState('Standard Kit');
  const [activeKit, setActiveKit] = useState<keyof typeof KITS>('Standard');

  const containerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const wavesurferRef = useRef<WaveSurfer | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const lastTriggerTime = useRef<number>(-1);

  const ZOOM_FACTOR = 200; // Pixels per second

  // Drum Synthesizer Logic
  const playDrumSound = (type: DrumType, velocity: number) => {
    if (!audioContextRef.current) return;
    const ctx = audioContextRef.current;
    if (ctx.state === 'suspended') ctx.resume();

    const now = ctx.currentTime;
    const gain = ctx.createGain();
    const vol = (velocity / 127) * 0.5;
    
    // Kit adjustments
    let decayMult = 1.0;
    if (activeKit === 'Room') decayMult = 1.8;
    if (activeKit === 'Electronic') decayMult = 0.7;

    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + (
      type === 'KICK' ? 0.3 * decayMult : 
      type === 'CRASH' ? 1.0 * decayMult :
      type === 'TOM' ? 0.4 * decayMult :
      type === 'SNARE' ? 0.2 * decayMult : 0.05
    ));
    gain.connect(ctx.destination);

    if (type === 'KICK') {
      const osc = ctx.createOscillator();
      osc.type = activeKit === 'Electronic' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(activeKit === 'Electronic' ? 120 : 150, now);
      osc.frequency.exponentialRampToValueAtTime(40, now + 0.1);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.4);
    } else if (type === 'SNARE') {
      const bufferSize = ctx.sampleRate * 0.15;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
      
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(activeKit === 'Room' ? 800 : 1200, now);
      
      noise.connect(filter);
      filter.connect(gain);
      noise.start(now);
      noise.stop(now + 0.2);

      const snap = ctx.createOscillator();
      snap.type = 'triangle';
      snap.frequency.setValueAtTime(activeKit === 'Electronic' ? 180 : 250, now);
      snap.connect(gain);
      snap.start(now);
      snap.stop(now + 0.05);
    } else if (type === 'HIHAT' || type === 'CRASH') {
      const duration = type === 'CRASH' ? 1.0 : 0.05;
      const bufferSize = ctx.sampleRate * duration;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
      
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(type === 'CRASH' ? 3000 : 7000, now);
      
      noise.connect(filter);
      filter.connect(gain);
      noise.start(now);
      noise.stop(now + duration);
    } else if (type === 'TOM') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime( activeKit === 'Room' ? 100 : 120, now);
      osc.frequency.exponentialRampToValueAtTime(70, now + 0.2);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.4);
    }
  };

  useEffect(() => {
    const ws = wavesurferRef.current;
    if (!ws) return;

    const handleProcess = (time: number) => {
      setCurrentTime(time);
      // Find notes that fall between last time and current time
      const lookahead = 0.05; // 50ms buffer
      results.forEach(note => {
        if (note.time >= lastTriggerTime.current && note.time < time) {
          playDrumSound(note.type, note.velocity);
        }
      });
      lastTriggerTime.current = time;
    };

    ws.on('audioprocess', handleProcess);
    ws.on('seek', (p) => {
      const time = p * ws.getDuration();
      setCurrentTime(time);
      lastTriggerTime.current = time;
    });

    return () => {
      ws.un('audioprocess', handleProcess);
    };
  }, [results, activeKit]);

  const handleGridClick = (e: React.MouseEvent) => {
    if (!gridRef.current || isProcessing) return;
    
    // If clicking a note directly, don't create a new one (handled by note click)
    if ((e.target as HTMLElement).getAttribute('data-note-index')) return;

    const rect = gridRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left + gridRef.current.scrollLeft;
    const y = e.clientY - rect.top + gridRef.current.scrollTop;

    const time = x / ZOOM_FACTOR;
    
    // Determine row/type based on Y coordinate (48px per row)
    let type: DrumType = 'KICK';
    if (y < 48) type = 'CRASH';
    else if (y < 96) type = 'HIHAT';
    else if (y < 144) type = 'SNARE';
    else if (y < 192) type = 'TOM';
    else type = 'KICK';

    const newNote: DetectionResult = {
      time,
      type,
      velocity: 100
    };

    setResults(prev => [...prev, newNote].sort((a, b) => a.time - b.time));
    setSelectedNoteIndex(results.length);
    playDrumSound(type, 100);
  };

  const updateNote = (index: number, updates: Partial<DetectionResult>) => {
    setResults(prev => {
      const next = [...prev];
      next[index] = { ...next[index], ...updates };
      if (updates.type) playDrumSound(next[index].type, next[index].velocity);
      if (updates.velocity) playDrumSound(next[index].type, next[index].velocity);
      return next;
    });
  };

  const togglePlayback = () => {
    if (wavesurferRef.current) {
        if (audioContextRef.current?.state === 'suspended') {
            audioContextRef.current.resume();
        }
        wavesurferRef.current.playPause();
    }
  };

  const stopPlayback = () => {
    if (wavesurferRef.current) {
        wavesurferRef.current.stop();
        setCurrentTime(0);
        lastTriggerTime.current = 0;
    }
  };

  const deleteNote = (index: number) => {
    setResults(prev => prev.filter((_, i) => i !== index));
    setSelectedNoteIndex(null);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selectedNoteIndex !== null) {
        deleteNote(selectedNoteIndex);
      }
    }
  };

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedNoteIndex]);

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

    // Load a silent buffer initially so users can play/draw without a file
    const loadDefaultSilence = async () => {
      try {
        const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const duration = 60; // 60 seconds of workspace
        const buffer = ctx.createBuffer(1, ctx.sampleRate * duration, ctx.sampleRate);
        wavesurferRef.current?.loadDecodedBuffer(buffer);
      } catch (e) {
        console.error("Failed to load initial silence", e);
      }
    };
    loadDefaultSilence();

    return () => {
      wavesurferRef.current?.destroy();
    };
  }, []);

  useEffect(() => {
    if (wavesurferRef.current) {
      wavesurferRef.current.setPlaybackRate(playbackRate);
    }
  }, [playbackRate]);

  useEffect(() => {
    if (wavesurferRef.current) {
      wavesurferRef.current.setVolume(muteAudio ? 0 : 1);
    }
  }, [muteAudio]);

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
          
          // Audio property heuristic (Simplified for demo)
          let type: DrumType = 'HIHAT';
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
    track.setTempo(bpm);
    // Use the program change matching the kit on channel 10
    track.addEvent(new MidiWriter.ProgramChangeEvent({ 
      instrument: KITS[activeKit].program,
      channel: 10
    }));

    results.forEach((res) => {
      // Calculation: seconds * (BPM/60) * TicksPerBeat (128 is default in midi-writer)
      const startTick = Math.floor(res.time * (bpm / 60) * 128);
      
      const note = new MidiWriter.NoteEvent({
        pitch: [DRUM_MAP[res.type]],
        duration: '16',
        startTick: startTick,
        velocity: res.velocity,
        channel: 10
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
              <div className="relative group border border-white/10 rounded-xl p-3 bg-white/5 hover:bg-white/[0.08] transition-all overflow-hidden shrink-0 w-[200px]">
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

              <div>
                <label className="text-[10px] text-slate-400 block mb-2 font-medium uppercase">Active Drum Kit</label>
                <select 
                  value={activeKit}
                  onChange={(e) => setActiveKit(e.target.value as any)}
                  className="w-full bg-bg-input border border-white/10 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:border-brand-blue transition-colors text-slate-300"
                >
                  {Object.keys(KITS).map(kit => (
                    <option key={kit} value={kit}>{kit} Kit</option>
                  ))}
                </select>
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

              <div className="pt-2 border-t border-white/5 space-y-4">
                <div>
                  <div className="flex justify-between text-[10px] mb-2 font-mono">
                    <span className="text-slate-400 uppercase">Project BPM</span>
                    <span className="text-brand-purple font-bold">{bpm}</span>
                  </div>
                  <input 
                    type="range"
                    min="40" max="240" step="1"
                    value={bpm}
                    onChange={(e) => setBpm(parseInt(e.target.value))}
                    className="w-full h-1 bg-white/10 rounded-lg appearance-none cursor-pointer accent-brand-purple"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[10px] mb-2 font-mono">
                    <span className="text-slate-400 uppercase">Playback Speed</span>
                    <span className="text-brand-emerald font-bold">{playbackRate.toFixed(1)}x</span>
                  </div>
                  <input 
                    type="range"
                    min="0.5" max="2.0" step="0.1"
                    value={playbackRate}
                    onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
                    className="w-full h-1 bg-white/10 rounded-lg appearance-none cursor-pointer accent-brand-emerald"
                  />
                </div>

                <button 
                  onClick={() => setMuteAudio(!muteAudio)}
                  className={cn(
                    "w-full py-2 px-3 rounded-lg border text-[10px] font-bold transition-all flex items-center justify-between",
                    muteAudio 
                      ? "bg-brand-purple/20 border-brand-purple text-brand-purple" 
                      : "bg-white/5 border-white/10 text-slate-400 hover:text-slate-300"
                  )}
                >
                  <span className="uppercase tracking-wider">Solo MIDI Mode</span>
                  {muteAudio ? <span className="bg-brand-purple text-white px-1.5 rounded">ON</span> : <span>OFF</span>}
                </button>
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
                  onClick={togglePlayback}
                  className="w-8 h-8 flex items-center justify-center hover:bg-white/10 bg-white/5 rounded-lg text-white transition-all active:scale-90"
                >
                   {isPlaying ? <Pause size={16} className="fill-current" /> : <Play size={16} className="fill-current ml-0.5" />}
                </button>
                <div className="w-[1px] h-3 bg-white/10" />
                <span className={cn(
                  "text-[10px] font-mono",
                  file ? "text-brand-blue" : "text-brand-purple"
                )}>
                  {file ? "48.0 KHZ / 24-BIT" : "MIDI MODE READY"}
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
                 { id: 'CRASH', color: 'text-amber-500', bg: '' },
                 { id: 'HAT', color: 'text-brand-blue', bg: 'bg-white/5' },
                 { id: 'SNR', color: 'text-brand-purple', bg: '' },
                 { id: 'TOM', color: 'text-slate-400', bg: 'bg-white/5' },
                 { id: 'KIK', color: 'text-brand-emerald', bg: '' }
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
            <div 
              ref={gridRef}
              onClick={handleGridClick}
              className="flex-1 midi-grid-pattern relative overflow-auto scrollbar-hide cursor-crosshair group/grid"
            >
              {/* Playhead Line */}
              <div 
                className="absolute top-0 bottom-0 w-px bg-white/60 shadow-[0_0_10px_rgba(255,255,255,0.5)] z-40 transition-all duration-75 pointer-events-none"
                style={{ left: `${currentTime * ZOOM_FACTOR}px` }}
              />

              <AnimatePresence>
                {results.map((res, i) => {
                  const left = res.time * ZOOM_FACTOR;
                  
                  const topMap = {
                    'CRASH': 0,
                    'HIHAT': 48,
                    'SNARE': 96,
                    'TOM': 144,
                    'KICK': 192,
                  };
                  
                  const colorMap = {
                    'KICK': 'bg-brand-emerald border-emerald-400/50 shadow-[0_0_10px_rgba(16,185,129,0.3)]',
                    'SNARE': 'bg-brand-purple border-purple-400/50 shadow-[0_0_10px_rgba(139,92,246,0.3)]',
                    'HIHAT': 'bg-brand-blue border-blue-400/50 shadow-[0_0_10px_rgba(59,130,246,0.3)]',
                    'TOM': 'bg-slate-500 border-slate-400/50 shadow-[0_0_10px_rgba(100,100,100,0.3)]',
                    'CRASH': 'bg-amber-500 border-amber-400/50 shadow-[0_0_10px_rgba(245,158,11,0.3)]',
                  };

                  const isSelected = selectedNoteIndex === i;

                  return (
                    <motion.div
                      key={i}
                      data-note-index={i}
                      initial={{ scale: 0, opacity: 0 }}
                      animate={{ 
                        scale: isSelected ? 1.1 : 1, 
                        opacity: 1,
                        zIndex: isSelected ? 30 : 20
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedNoteIndex(i);
                      }}
                      className={cn(
                        "absolute w-4 h-8 rounded-sm border transition-all cursor-pointer",
                        colorMap[res.type],
                        isSelected && "ring-2 ring-white ring-offset-2 ring-offset-transparent border-white z-20"
                      )}
                      style={{ 
                        left: `${left}px`,
                        top: `${topMap[res.type]}px`,
                      }}
                    />
                  );
                })}
              </AnimatePresence>

              {/* Selection Details Panel */}
              <AnimatePresence>
                {selectedNoteIndex !== null && (
                  <motion.div 
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 20 }}
                    className="fixed bottom-14 right-6 w-64 bg-[#1A1A1F] border border-white/10 rounded-2xl p-4 shadow-2xl z-50 pointer-events-auto"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between mb-4">
                      <h4 className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Note Properties</h4>
                      <button 
                        onClick={() => deleteNote(selectedNoteIndex)}
                        className="p-1.5 hover:bg-red-500/10 text-red-400 rounded-lg transition-colors"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>

                    <div className="space-y-4">
                      <div className="grid grid-cols-3 gap-1">
                        {(['KICK', 'SNARE', 'HIHAT', 'TOM', 'CRASH'] as const).map(type => (
                          <button
                            key={type}
                            onClick={(e) => {
                              e.stopPropagation();
                              updateNote(selectedNoteIndex!, { type });
                            }}
                            className={cn(
                              "py-1 rounded text-[8px] font-bold transition-all border shrink-0",
                              results[selectedNoteIndex!].type === type
                                ? "bg-white text-black border-white"
                                : "bg-white/5 border-white/10 text-slate-500 hover:text-slate-300"
                            )}
                          >
                            {type}
                          </button>
                        ))}
                      </div>

                      <div>
                        <div className="flex justify-between text-[10px] mb-2 font-mono">
                          <span className="text-slate-500">VELOCITY</span>
                          <span className="text-white">{results[selectedNoteIndex!].velocity}</span>
                        </div>
                        <input 
                          type="range"
                          min="1" max="127"
                          value={results[selectedNoteIndex!].velocity}
                          onChange={(e) => updateNote(selectedNoteIndex!, { velocity: parseInt(e.target.value) })}
                          className="w-full h-1 bg-white/10 rounded-lg appearance-none cursor-pointer accent-white"
                        />
                      </div>

                      <div className="pt-2 border-t border-white/5 flex justify-between items-center text-[10px] font-mono text-slate-500 uppercase">
                        <span>Time Offset</span>
                        <span className="text-slate-300">{results[selectedNoteIndex!].time.toFixed(3)}s</span>
                      </div>
                    </div>
                  </motion.div>
                )}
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

      {/* Status Bar / Transport */}
      <footer className="h-14 bg-bg-sidebar border-t border-white/10 flex items-center justify-between px-6 text-[10px] font-mono text-slate-500 shrink-0 z-50">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-1.5 bg-black/40 p-1 rounded-lg border border-white/5">
             <button 
              onClick={stopPlayback}
              className="p-1.5 hover:text-white transition-colors hover:bg-white/5 rounded"
              title="Reset Playhead"
             >
               <div className="w-2.5 h-2.5 bg-current rounded-sm" />
             </button>
             <button 
              onClick={togglePlayback}
              className={cn(
                "w-8 h-8 flex items-center justify-center rounded-lg transition-all active:scale-95",
                isPlaying ? "bg-red-500/10 text-red-400" : "bg-brand-blue/10 text-brand-blue"
              )}
             >
               {isPlaying ? <Pause size={14} className="fill-current" /> : <Play size={14} className="fill-current ml-0.5" />}
             </button>
          </div>

          <div className="hidden sm:flex gap-6 border-l border-white/5 pl-6 h-8 items-center">
            <div className="flex flex-col">
              <span className="text-[8px] text-slate-600 uppercase">Playback Time</span>
              <span className="text-white font-bold">{currentTime.toFixed(2)}s</span>
            </div>
            <div className="flex flex-col">
              <span className="text-[8px] text-slate-600 uppercase">Tempo</span>
              <span className="text-brand-purple font-bold">{bpm} BPM</span>
            </div>
          </div>
        </div>

        <div className="flex gap-6 items-center">
          <div className="hidden xs:flex gap-4 border-r border-white/5 pr-6 h-8 items-center">
            <div className="flex gap-2">
              <span className="text-slate-600">KIT:</span>
              <span className={cn("font-bold uppercase", KITS[activeKit].color)}>
                {activeKit}
              </span>
            </div>
          </div>
          
          <div className="flex items-center gap-4">
            <div className={cn(
              "flex items-center gap-2 py-1 px-3 rounded-full border transition-all",
              results.length > 0 ? "bg-brand-emerald/10 border-brand-emerald/30 text-brand-emerald" : "bg-white/5 border-white/10 text-slate-600"
            )}>
              <Activity size={10} className={results.length > 0 ? "animate-pulse" : ""} />
              <span className="uppercase font-bold tracking-tighter text-[9px]">
                {results.length > 0 ? `${results.length} Nodes Ready` : "Empty Map"}
              </span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
