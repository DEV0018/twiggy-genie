"use client";
import { useCallback, useEffect, useRef, useState } from "react";
type Recognition = { lang: string; interimResults: boolean; start(): void; stop(): void; abort(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };
/** Speech in and out through the browser. Nothing here can confirm an order that typed text could not: speech becomes an ordinary message. */
export function useVoice(onFinal: (text: string) => void, onProblem: (message: string) => void) {
  const [supported, setSupported] = useState(false); const [listening, setListening] = useState(false); const [interim, setInterim] = useState(""); const [speakOn, setSpeakOn] = useState(false);
  const rec = useRef<Recognition | null>(null); const fin = useRef(onFinal); fin.current = onFinal; const bad = useRef(onProblem); bad.current = onProblem;
  useEffect(() => { const w = window as unknown as Record<string, unknown>; setSupported(Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition)); return () => { rec.current?.abort(); window.speechSynthesis?.cancel(); }; }, []);
  const listen = useCallback((lang: string) => {
    if (rec.current) return rec.current.stop();
    const w = window as unknown as Record<string, new () => Recognition>; const r = new (w.SpeechRecognition ?? w.webkitSpeechRecognition)!(); let text = "";
    window.speechSynthesis?.cancel(); r.lang = lang; r.interimResults = true;
    r.onresult = (e) => { text = Array.from(e.results, (x) => x[0]!.transcript).join(" "); setInterim(text); };
    r.onerror = (e) => { if (e.error !== "aborted") bad.current(e.error === "not-allowed" ? "Microphone access is blocked. Allow it in your browser settings." : e.error === "no-speech" ? "I did not hear anything. Try again." : "Speech recognition stopped. Try again or type instead."); };
    r.onend = () => { rec.current = null; setListening(false); setInterim(""); if (text.trim()) fin.current(text.trim()); };
    rec.current = r; setListening(true); r.start();
  }, []);
  const speak = useCallback((text: string, lang: string) => { if (!window.speechSynthesis) return; window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text.replace(/₹/g, "rupees ")); u.lang = lang; window.speechSynthesis.speak(u); }, []);
  return { supported, listening, interim, listen, speak, speakOn, setSpeakOn };
}
