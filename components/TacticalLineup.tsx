import React, { useEffect, useMemo, useState } from 'react';
import { Activity, Student, Lineup, LineupPosition } from '../types';
import { X, Save, Printer, Search, ArrowLeftRight, Eraser, CheckCircle2, XCircle } from 'lucide-react';
import { jsPDF } from 'jspdf';

// Escalação do jogo, pensada para o celular:
// 1) escolha o esquema; 2) toque em cada jogador da lista para colocá-lo em campo
//    (ou no banco); 3) toque em duas posições do campo para trocá-las de lugar.

interface TacticalLineupProps {
  activity: Activity;
  students: Student[];
  onSave: (lineup: Lineup) => void;
  onClose: () => void;
}

type Base = Omit<LineupPosition, 'studentId' | 'jerseyNumber'>;

const FORMATIONS: Record<string, Base[]> = {
  '4-4-2': [
    { id: 'gk', label: 'GOL', x: 50, y: 90 },
    { id: 'rb', label: 'LD', x: 85, y: 70 },
    { id: 'rcb', label: 'ZAD', x: 65, y: 75 },
    { id: 'lcb', label: 'ZAE', x: 35, y: 75 },
    { id: 'lb', label: 'LE', x: 15, y: 70 },
    { id: 'rm', label: 'MD', x: 80, y: 45 },
    { id: 'rcm', label: 'MC', x: 60, y: 50 },
    { id: 'lcm', label: 'MC', x: 40, y: 50 },
    { id: 'lm', label: 'ME', x: 20, y: 45 },
    { id: 'rs', label: 'ATA', x: 60, y: 20 },
    { id: 'ls', label: 'ATA', x: 40, y: 20 },
  ],
  '4-3-3': [
    { id: 'gk', label: 'GOL', x: 50, y: 90 },
    { id: 'rb', label: 'LD', x: 85, y: 70 },
    { id: 'rcb', label: 'ZAD', x: 65, y: 75 },
    { id: 'lcb', label: 'ZAE', x: 35, y: 75 },
    { id: 'lb', label: 'LE', x: 15, y: 70 },
    { id: 'rcm', label: 'MC', x: 70, y: 50 },
    { id: 'cm', label: 'MC', x: 50, y: 55 },
    { id: 'lcm', label: 'MC', x: 30, y: 50 },
    { id: 'rw', label: 'PD', x: 80, y: 25 },
    { id: 'st', label: 'CA', x: 50, y: 15 },
    { id: 'lw', label: 'PE', x: 20, y: 25 },
  ],
  '3-5-2': [
    { id: 'gk', label: 'GOL', x: 50, y: 90 },
    { id: 'rcb', label: 'ZAD', x: 75, y: 75 },
    { id: 'cb', label: 'ZAC', x: 50, y: 75 },
    { id: 'lcb', label: 'ZAE', x: 25, y: 75 },
    { id: 'rm', label: 'MD', x: 85, y: 50 },
    { id: 'rcm', label: 'MC', x: 65, y: 55 },
    { id: 'cm', label: 'MC', x: 50, y: 55 },
    { id: 'lcm', label: 'MC', x: 35, y: 55 },
    { id: 'lm', label: 'ME', x: 15, y: 50 },
    { id: 'rs', label: 'ATA', x: 65, y: 20 },
    { id: 'ls', label: 'ATA', x: 35, y: 20 },
  ],
  '4-2-3-1': [
    { id: 'gk', label: 'GOL', x: 50, y: 90 },
    { id: 'rb', label: 'LD', x: 85, y: 70 },
    { id: 'rcb', label: 'ZAD', x: 65, y: 75 },
    { id: 'lcb', label: 'ZAE', x: 35, y: 75 },
    { id: 'lb', label: 'LE', x: 15, y: 70 },
    { id: 'rdm', label: 'VOL', x: 60, y: 55 },
    { id: 'ldm', label: 'VOL', x: 40, y: 55 },
    { id: 'ram', label: 'MD', x: 80, y: 35 },
    { id: 'cam', label: 'MC', x: 50, y: 35 },
    { id: 'lam', label: 'ME', x: 20, y: 35 },
    { id: 'st', label: 'CA', x: 50, y: 15 },
  ],
  // Society (7 jogadores)
  'Society 2-3-1': [
    { id: 'gk', label: 'GOL', x: 50, y: 90 },
    { id: 'rcb', label: 'ZAD', x: 68, y: 72 },
    { id: 'lcb', label: 'ZAE', x: 32, y: 72 },
    { id: 'rm', label: 'MD', x: 82, y: 47 },
    { id: 'cm', label: 'MC', x: 50, y: 50 },
    { id: 'lm', label: 'ME', x: 18, y: 47 },
    { id: 'st', label: 'ATA', x: 50, y: 20 },
  ],
  'Society 3-2-1': [
    { id: 'gk', label: 'GOL', x: 50, y: 90 },
    { id: 'rcb', label: 'ZAD', x: 78, y: 70 },
    { id: 'cb', label: 'ZAC', x: 50, y: 74 },
    { id: 'lcb', label: 'ZAE', x: 22, y: 70 },
    { id: 'rcm', label: 'MC', x: 66, y: 46 },
    { id: 'lcm', label: 'MC', x: 34, y: 46 },
    { id: 'st', label: 'ATA', x: 50, y: 20 },
  ],
  // Futsal (5 jogadores)
  'Futsal 2-2': [
    { id: 'gk', label: 'GOL', x: 50, y: 90 },
    { id: 'rcb', label: 'FIX', x: 68, y: 66 },
    { id: 'lcb', label: 'FIX', x: 32, y: 66 },
    { id: 'rw', label: 'ALA', x: 68, y: 30 },
    { id: 'lw', label: 'ALA', x: 32, y: 30 },
  ],
  'Futsal 1-2-1': [
    { id: 'gk', label: 'GOL', x: 50, y: 90 },
    { id: 'cb', label: 'FIX', x: 50, y: 68 },
    { id: 'rw', label: 'ALA', x: 80, y: 45 },
    { id: 'lw', label: 'ALA', x: 20, y: 45 },
    { id: 'st', label: 'PIV', x: 50, y: 20 },
  ],
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const firstNames = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).join(' ');

export const TacticalLineup: React.FC<TacticalLineupProps> = ({ activity, students, onSave, onClose }) => {
  const [lineup, setLineup] = useState<Lineup>(() => {
    const saved = activity.lineup;
    if (saved && Array.isArray(saved.starting)) return { formation: saved.formation || '4-4-2', starting: saved.starting, reserves: saved.reserves || [] };
    return { formation: '4-4-2', starting: FORMATIONS['4-4-2'].map(p => ({ ...p })), reserves: [] };
  });
  const [selectedPosId, setSelectedPosId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState(false);

  // Esc fecha e trava a rolagem do fundo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const byId = useMemo(() => new Map(students.map(s => [s.id, s])), [students]);
  const rsvpOf = (id: string) => activity.rsvps?.find(r => r.studentId === id)?.status;

  // Convocados: turma do jogo ou participantes marcados (+ quem já está escalado).
  const called = useMemo(() => {
    const ids = new Set<string>(
      activity.groupId
        ? students.filter(s => s.active && (s.groupIds || []).includes(activity.groupId!)).map(s => s.id)
        : activity.participants || []
    );
    lineup.starting.forEach(p => p.studentId && ids.add(p.studentId));
    lineup.reserves.forEach(r => ids.add(r.studentId));
    return ids;
  }, [activity, students]); // eslint-disable-line react-hooks/exhaustive-deps

  const pool = useMemo(() => {
    const base = showAll || called.size === 0 ? students.filter(s => s.active || called.has(s.id)) : students.filter(s => called.has(s.id));
    const q = search.trim().toLowerCase();
    return base
      .filter(s => !q || s.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const d = (rsvpOf(a.id) === 'DECLINED' ? 1 : 0) - (rsvpOf(b.id) === 'DECLINED' ? 1 : 0);
        return d || a.name.localeCompare(b.name);
      });
  }, [students, called, showAll, search]); // eslint-disable-line react-hooks/exhaustive-deps

  const posOf = (studentId: string) => lineup.starting.find(p => p.studentId === studentId);
  const isReserve = (studentId: string) => lineup.reserves.some(r => r.studentId === studentId);
  const jerseyOf = (studentId: string) => posOf(studentId)?.jerseyNumber ?? lineup.reserves.find(r => r.studentId === studentId)?.jerseyNumber ?? '';
  const filled = lineup.starting.filter(p => p.studentId).length;
  const selectedPos = lineup.starting.find(p => p.id === selectedPosId) || null;
  // Posição onde o próximo titular vai entrar: a selecionada no campo ou a primeira vaga livre.
  const target = selectedPos || lineup.starting.find(p => !p.studentId) || null;

  // Tira o jogador de onde estiver (campo ou banco).
  const without = (l: Lineup, studentId: string): Lineup => ({
    ...l,
    starting: l.starting.map(p => (p.studentId === studentId ? { ...p, studentId: undefined, jerseyNumber: undefined } : p)),
    reserves: l.reserves.filter(r => r.studentId !== studentId),
  });

  const changeFormation = (formation: string) => {
    if (formation === lineup.formation) return;
    const base = FORMATIONS[formation];
    const old = lineup.starting.filter(p => p.studentId);
    const keep = new Map(old.filter(p => base.some(b => b.id === p.id)).map(p => [p.id, p]));
    const displaced = old.filter(p => !keep.has(p.id));
    const starting: LineupPosition[] = base.map(b => {
      const k = keep.get(b.id) || (displaced.length ? displaced.shift() : undefined);
      return { ...b, studentId: k?.studentId, jerseyNumber: k?.jerseyNumber };
    });
    // Quem não coube no novo esquema vai para o banco.
    const reserves = [...lineup.reserves, ...displaced.map(p => ({ studentId: p.studentId!, jerseyNumber: p.jerseyNumber }))];
    setLineup({ formation, starting, reserves });
    setSelectedPosId(null);
  };

  // Coloca em campo: na posição selecionada ou na primeira vaga livre.
  const putOnField = (studentId: string) => {
    const current = posOf(studentId);
    // Já está em campo e nenhuma outra posição foi escolhida: só seleciona a posição dele.
    if (current && (!selectedPos || selectedPos.id === current.id)) { setSelectedPosId(current.id); return; }
    const jersey = jerseyOf(studentId) || undefined;
    let l = without(lineup, studentId);
    if (!target) { alert('Todas as posições já estão ocupadas. Toque numa posição do campo para substituir o jogador.'); return; }
    // Quem estava na posição selecionada vai para o banco.
    const out = target.studentId;
    l = { ...l, starting: l.starting.map(p => (p.id === target.id ? { ...p, studentId, jerseyNumber: jersey } : p)) };
    if (out) l = { ...l, reserves: [...l.reserves, { studentId: out, jerseyNumber: target.jerseyNumber }] };
    setLineup(l);
    setSelectedPosId(null);
  };
  const putOnBench = (studentId: string) => {
    const jersey = jerseyOf(studentId) || undefined;
    const l = without(lineup, studentId);
    setLineup({ ...l, reserves: [...l.reserves, { studentId, jerseyNumber: jersey }] });
  };
  const leaveOut = (studentId: string) => setLineup(without(lineup, studentId));

  const setJersey = (studentId: string, value: string) => {
    const v = value.replace(/\D/g, '').slice(0, 3) || undefined;
    setLineup(l => ({
      ...l,
      starting: l.starting.map(p => (p.studentId === studentId ? { ...p, jerseyNumber: v } : p)),
      reserves: l.reserves.map(r => (r.studentId === studentId ? { ...r, jerseyNumber: v } : r)),
    }));
  };

  // Toque no campo: seleciona; tocando numa segunda posição, troca as duas de lugar.
  const tapPosition = (posId: string) => {
    if (!selectedPosId) return setSelectedPosId(posId);
    if (selectedPosId === posId) return setSelectedPosId(null);
    const a = lineup.starting.find(p => p.id === selectedPosId)!;
    const b = lineup.starting.find(p => p.id === posId)!;
    setLineup({
      ...lineup,
      starting: lineup.starting.map(p =>
        p.id === a.id ? { ...p, studentId: b.studentId, jerseyNumber: b.jerseyNumber }
          : p.id === b.id ? { ...p, studentId: a.studentId, jerseyNumber: a.jerseyNumber } : p),
    });
    setSelectedPosId(null);
  };

  const clearAll = () => {
    if (!confirm('Limpar toda a escalação?')) return;
    setLineup({ ...lineup, starting: lineup.starting.map(p => ({ ...p, studentId: undefined, jerseyNumber: undefined })), reserves: [] });
    setSelectedPosId(null);
  };

  const save = () => {
    setSaving(true);
    // Remove reservas de alunos que não existem mais.
    onSave({ ...lineup, reserves: lineup.reserves.filter(r => byId.has(r.studentId)) });
  };

  const handlePrint = async () => {
    const doc = new jsPDF();
    const title = `Escalação: ${activity.title}`;
    const date = new Date(activity.date).toLocaleDateString('pt-BR');
    
    // Helper to load image as base64 and crop to circle
    const loadImage = (url: string): Promise<string> => {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'Anonymous';
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const size = Math.min(img.width, img.height);
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) return reject('Could not get context');
          
          // Create circular clip
          ctx.beginPath();
          ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
          ctx.clip();
          
          // Draw image centered
          ctx.drawImage(
            img,
            (img.width - size) / 2,
            (img.height - size) / 2,
            size,
            size,
            0,
            0,
            size,
            size
          );
          
          resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = reject;
        img.src = url;
      });
    };

    // Header
    doc.setFontSize(20);
    doc.setTextColor(40, 40, 40);
    doc.text(title, 14, 20);
    
    doc.setFontSize(11);
    doc.setTextColor(100, 100, 100);
    doc.text(`Data: ${date} | Adversário: ${activity.opponent || 'N/A'}`, 14, 28);
    doc.text(`Esquema Tático: ${lineup.formation}`, 14, 34);

    // Field Dimensions & Position
    const fieldX = 14;
    const fieldY = 45;
    const fieldW = 110;
    const fieldH = 160;

    // Draw Field Background
    doc.setFillColor(16, 120, 60); // Emerald-700
    doc.rect(fieldX, fieldY, fieldW, fieldH, 'F');
    
    // Draw Field Markings
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.5);
    doc.rect(fieldX, fieldY, fieldW, fieldH); // Border
    
    // Mid line
    doc.line(fieldX, fieldY + fieldH/2, fieldX + fieldW, fieldY + fieldH/2);
    // Center circle
    doc.circle(fieldX + fieldW/2, fieldY + fieldH/2, 15);
    
    // Penalty areas
    doc.rect(fieldX + fieldW/6, fieldY, fieldW * 2/3, 20); // Top
    doc.rect(fieldX + fieldW/6, fieldY + fieldH - 20, fieldW * 2/3, 20); // Bottom

    // Draw Players on Field
    for (const pos of lineup.starting) {
      const student = students.find(s => s.id === pos.studentId);
      const px = fieldX + (pos.x / 100) * fieldW;
      const py = fieldY + (pos.y / 100) * fieldH;
      const radius = 6;
      
      // Player Circle Background
      doc.setFillColor(255, 255, 255);
      doc.circle(px, py, radius, 'F');
      
      if (student) {
        // Try to add photo
        if (student.photoUrl) {
          try {
            const base64 = await loadImage(student.photoUrl);
            // Draw circular image
            doc.addImage(base64, 'PNG', px - radius, py - radius, radius * 2, radius * 2);
          } catch (e) {
            console.warn("Could not load student photo for PDF", e);
            // Fallback to label
            doc.setFontSize(7);
            doc.setTextColor(0, 100, 0);
            doc.setFont('helvetica', 'bold');
            doc.text(pos.label, px, py + 1, { align: 'center' });
          }
        } else {
          // Position Label (inside circle)
          doc.setFontSize(7);
          doc.setTextColor(0, 100, 0);
          doc.setFont('helvetica', 'bold');
          doc.text(pos.label, px, py + 1, { align: 'center' });
        }
        
        // Player Circle Border (drawn after image to ensure clean edges)
        doc.setDrawColor(0, 100, 0);
        doc.setLineWidth(0.3);
        doc.circle(px, py, radius, 'S');

        // Jersey Number Badge in PDF
        if (pos.jerseyNumber) {
          const badgeRadius = 2.5;
          const bx = px + 4;
          const by = py + 4;
          doc.setFillColor(0, 100, 0);
          doc.circle(bx, by, badgeRadius, 'F');
          doc.setTextColor(255, 255, 255);
          doc.setFontSize(5);
          doc.text(pos.jerseyNumber, bx, by + 0.5, { align: 'center' });
        }

        // Student Name (below circle)
        doc.setFontSize(8);
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        const displayName = student.name.length > 12 ? student.name.substring(0, 10) + '..' : student.name;
        doc.text(displayName, px, py + 9, { align: 'center' });
      } else {
        // Empty position label
        doc.setDrawColor(0, 100, 0);
        doc.setLineWidth(0.3);
        doc.circle(px, py, radius, 'S');
        
        doc.setFontSize(7);
        doc.setTextColor(150, 150, 150);
        doc.text(pos.label, px, py + 1, { align: 'center' });
      }
    }

    // Reserves Section (to the right of the field)
    const reservesX = 135;
    doc.setTextColor(40, 40, 40);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('Reservas:', reservesX, 50);
    
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    lineup.reserves.forEach((reserve, i) => {
      const student = students.find(s => s.id === reserve.studentId);
      if (student) {
        const text = reserve.jerseyNumber ? `${reserve.jerseyNumber} - ${student.name}` : student.name;
        doc.text(`• ${text}`, reservesX, 60 + (i * 7));
      }
    });

    // Footer
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.text('Gerado por Garotos do Martinica', 14, 285);

    doc.save(`Escalacao_${activity.title}_${activity.date}.pdf`);
  };

  const formations = Object.keys(FORMATIONS);
  const benchCount = lineup.reserves.length;

  return (
    <div className="fixed inset-0 z-50 flex items-stretch md:items-center justify-center bg-black/60 backdrop-blur-sm md:p-4" onClick={onClose}>
      <div
        role="dialog" aria-modal="true" aria-label="Escalação"
        className="bg-white md:rounded-2xl shadow-2xl w-full max-w-5xl flex flex-col overflow-hidden h-full md:h-[90vh]"
        style={{ maxHeight: '100dvh' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="shrink-0 px-3 md:px-4 pt-3 pb-2 border-b bg-white">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-bold text-gray-900 text-base md:text-lg leading-tight">Escalação</h3>
              <p className="text-xs text-gray-500 truncate">{activity.title}{activity.opponent ? ` · x ${activity.opponent}` : ''}</p>
            </div>
            <button onClick={onClose} className="p-2 -m-1 text-gray-400 hover:text-gray-700 rounded-lg" aria-label="Fechar"><X className="w-6 h-6" /></button>
          </div>
          <div className="mt-2 -mx-3 md:mx-0 px-3 md:px-0 flex gap-1.5 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
            {formations.map(f => (
              <button
                key={f}
                onClick={() => changeFormation(f)}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${lineup.formation === f ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        {/* Corpo: no celular rola tudo junto; no computador, campo e lista lado a lado */}
        <div className="flex-1 min-h-0 overflow-y-auto md:overflow-hidden md:flex">
          {/* Campo */}
          <div className="bg-emerald-800 p-3 md:w-[46%] md:overflow-y-auto md:flex md:flex-col md:justify-center">
            <div
              className="relative mx-auto w-full rounded-lg border-2 border-white/40 bg-emerald-700 overflow-hidden select-none"
              style={{ aspectRatio: '3 / 4', maxWidth: 'min(100%, calc(52dvh * 0.75))' }}
            >
              <div className="absolute inset-0 pointer-events-none">
                <div className="absolute top-0 left-1/2 -translate-x-1/2 w-1/2 h-[14%] border-b-2 border-x-2 border-white/40" />
                <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1/2 h-[14%] border-t-2 border-x-2 border-white/40" />
                <div className="absolute top-1/2 left-0 w-full h-0.5 bg-white/40" />
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[28%] aspect-square border-2 border-white/40 rounded-full" />
              </div>
              {lineup.starting.map(pos => {
                const s = pos.studentId ? byId.get(pos.studentId) : undefined;
                const sel = pos.id === selectedPosId;
                const isTarget = pos.id === target?.id;
                return (
                  <button
                    key={pos.id}
                    type="button"
                    onClick={() => tapPosition(pos.id)}
                    className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center w-[19%] focus:outline-none"
                    style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                    aria-label={`${pos.label}${s ? `: ${s.name}` : ' (vaga)'}`}
                    aria-pressed={sel}
                  >
                    {isTarget && (
                      <span className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-yellow-300 px-1.5 py-px text-[9px] font-black uppercase text-yellow-900 shadow animate-bounce">
                        {s ? 'Substituir' : 'Entra aqui'}
                      </span>
                    )}
                    <span className={`relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border-2 shadow-md text-[11px] font-black overflow-hidden transition-transform
                      ${isTarget ? 'ring-4 ring-yellow-300 scale-110' : ''}
                      ${isTarget && !s ? 'bg-yellow-300 border-yellow-100 text-yellow-900' : s ? 'bg-white border-white text-emerald-800' : 'bg-emerald-600/40 border-dashed border-white/60 text-white/80'}`}>
                      {s ? (pos.jerseyNumber || (s.photoUrl ? <img src={s.photoUrl} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" /> : initials(s.name))) : '+'}
                    </span>
                    <span className={`mt-0.5 max-w-full px-1 rounded text-[9px] sm:text-[10px] leading-tight font-semibold truncate ${isTarget ? 'bg-yellow-300 text-yellow-900' : 'bg-black/55 text-white'}`}>
                      {s ? firstNames(s.name) : pos.label}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-center text-[11px] text-emerald-100">
              {selectedPos
                ? selectedPos.studentId
                  ? `${selectedPos.label} selecionado: toque em outra posição para trocar, ou num jogador da lista para substituir.`
                  : `Vaga ${selectedPos.label} selecionada: toque num jogador da lista.`
                : 'Toque num jogador da lista para escalar. Toque em duas posições para trocá-las.'}
            </p>
            {selectedPos?.studentId && (
              <div className="mt-2 flex justify-center gap-2">
                <button onClick={() => { putOnBench(selectedPos.studentId!); setSelectedPosId(null); }} className="px-3 py-1.5 rounded-lg bg-white/15 text-white text-xs font-bold">Mandar p/ banco</button>
                <button onClick={() => { leaveOut(selectedPos.studentId!); setSelectedPosId(null); }} className="px-3 py-1.5 rounded-lg bg-white/15 text-white text-xs font-bold">Tirar</button>
              </div>
            )}
          </div>

          {/* Lista de jogadores */}
          <div className="md:flex-1 md:overflow-y-auto bg-gray-50">
            <div className="sticky top-0 z-10 bg-gray-50/95 backdrop-blur px-3 pt-3 pb-2 border-b">
              <div className="flex items-center justify-between gap-2 text-xs mb-2">
                <span className="font-bold text-gray-700">Em campo <span className="text-emerald-700">{filled}/{lineup.starting.length}</span> · Banco <span className="text-blue-700">{benchCount}</span></span>
                <button onClick={clearAll} className="flex items-center gap-1 text-gray-500 hover:text-red-600 font-bold"><Eraser className="w-3.5 h-3.5" /> Limpar</button>
              </div>
              <div className={`mb-2 flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs ${target ? 'bg-yellow-100 border border-yellow-300 text-yellow-900' : 'bg-green-50 border border-green-200 text-green-800'}`} aria-live="polite">
                {target ? (
                  <>
                    <span className="shrink-0 rounded-md bg-yellow-300 px-2 py-1 text-sm font-black">{target.label}</span>
                    <span className="min-w-0">
                      {target.studentId
                        ? <>O próximo <strong>Tit</strong> substitui <strong>{firstNames(byId.get(target.studentId)?.name || '')}</strong> na posição <strong>{target.label}</strong>.</>
                        : <>O próximo <strong>Tit</strong> entra na posição <strong>{target.label}</strong>.</>}
                      <span className="block text-[11px] opacity-80">Para escolher outra posição, toque nela no campo.</span>
                    </span>
                  </>
                ) : (
                  <span className="font-bold">Time completo! Toque numa posição do campo para substituir alguém.</span>
                )}
              </div>
              <div className="relative">
                <Search className="w-4 h-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Buscar jogador"
                  className="w-full pl-8 pr-3 py-2 text-sm border border-gray-200 rounded-lg bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              {called.size > 0 && (
                <label className="mt-2 flex items-center gap-2 text-xs text-gray-600">
                  <input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} />
                  Mostrar todos os alunos ativos (não só os convocados)
                </label>
              )}
            </div>

            <ul className="p-2 space-y-1.5">
              {pool.length === 0 && <li className="text-center text-sm text-gray-400 py-8">Nenhum jogador encontrado.</li>}
              {pool.map(s => {
                const pos = posOf(s.id);
                const bench = isReserve(s.id);
                const rsvp = rsvpOf(s.id);
                const state = pos ? 'field' : bench ? 'bench' : 'out';
                return (
                  <li key={s.id} className={`flex items-center gap-2 rounded-xl border bg-white p-2 ${state === 'field' ? 'border-emerald-300' : state === 'bench' ? 'border-blue-200' : 'border-gray-100'}`}>
                    <button
                      type="button"
                      onClick={() => (state === 'field' && !selectedPosId ? setSelectedPosId(pos!.id) : putOnField(s.id))}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                      title={state === 'field' ? 'Selecionar no campo' : 'Escalar como titular'}
                    >
                      <span className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-[11px] font-black overflow-hidden ${state === 'field' ? 'bg-emerald-600 text-white' : state === 'bench' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500'}`}>
                        {s.photoUrl ? <img src={s.photoUrl} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" /> : initials(s.name)}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-gray-800 truncate">{s.name}</span>
                        <span className="flex items-center gap-1 text-[11px]">
                          {state === 'field' && <span className="font-bold text-emerald-700">Titular · {pos!.label}</span>}
                          {state === 'bench' && <span className="font-bold text-blue-700">Banco</span>}
                          {state === 'out' && <span className="text-gray-400">Fora</span>}
                          {rsvp === 'CONFIRMED' && <span className="flex items-center gap-0.5 text-green-600"><CheckCircle2 className="w-3 h-3" />confirmou</span>}
                          {rsvp === 'DECLINED' && <span className="flex items-center gap-0.5 text-red-500"><XCircle className="w-3 h-3" />não vai</span>}
                        </span>
                      </span>
                    </button>
                    {state !== 'out' && (
                      <input
                        value={jerseyOf(s.id)}
                        onChange={e => setJersey(s.id, e.target.value)}
                        inputMode="numeric"
                        placeholder="nº"
                        aria-label={`Número da camisa de ${s.name}`}
                        className="w-11 shrink-0 text-center text-sm border border-gray-200 rounded-lg py-1.5 outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    )}
                    <div className="flex shrink-0 rounded-lg border border-gray-200 overflow-hidden text-[11px] font-bold" role="group" aria-label={`Situação de ${s.name}`}>
                      <button type="button" onClick={() => putOnField(s.id)} aria-pressed={state === 'field'} title={target && state !== 'field' ? `Titular na posição ${target.label}` : 'Titular'} className={`px-2 py-2 ${state === 'field' ? 'bg-emerald-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>
                        {state === 'field' && selectedPosId && selectedPosId !== pos!.id ? <ArrowLeftRight className="w-3.5 h-3.5" /> : state !== 'field' && target ? <span className="flex flex-col leading-none"><span>Tit</span><span className="text-[9px] text-yellow-700">{target.label}</span></span> : 'Tit'}
                      </button>
                      <button type="button" onClick={() => putOnBench(s.id)} aria-pressed={state === 'bench'} className={`px-2 py-2 border-l border-gray-200 ${state === 'bench' ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>Res</button>
                      <button type="button" onClick={() => leaveOut(s.id)} aria-pressed={state === 'out'} className={`px-2 py-2 border-l border-gray-200 ${state === 'out' ? 'bg-gray-500 text-white' : 'text-gray-600 hover:bg-gray-50'}`} aria-label="Fora">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        {/* Rodapé */}
        <div className="shrink-0 border-t bg-white p-3 flex gap-2" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <button onClick={handlePrint} className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gray-100 text-gray-700 text-sm font-bold hover:bg-gray-200">
            <Printer className="w-4 h-4" /> PDF
          </button>
          <button onClick={save} disabled={saving} className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-emerald-600 text-white text-sm font-black hover:bg-emerald-700 disabled:opacity-60">
            <Save className="w-4 h-4" /> Salvar escalação
          </button>
        </div>
      </div>
    </div>
  );
};
