import React, { useEffect, useState } from 'react';
import { X, UserMinus } from 'lucide-react';
import { Activity, Student } from '../types';

// Desconvocar atletas de um jogo, com aviso opcional no WhatsApp do responsável.
// O texto pode ser editado; {responsavel}, {atleta}, {jogo} e {data} são trocados para cada atleta.

export const DEFAULT_UNCALL_TEXT =
  'Olá {responsavel}, aqui é da Garotos do Martinica! ⚽\n\nComo não houve confirmação de presença, o atleta *{atleta}* está *desconvocado* do jogo *{jogo}* ({data}).\n\nQualquer dúvida, fale com a comissão técnica.';

export const fillUncallText = (template: string, activity: Activity, student: Student, date: string) =>
  template
    .split('{responsavel}').join(student.guardian?.name?.split(' ')[0] || 'responsável')
    .split('{atleta}').join(student.name)
    .split('{jogo}').join(activity.title)
    .split('{data}').join(date);

interface Props {
  activity: Activity;
  athletes: Student[];          // quem será desconvocado
  dateLabel: string;
  onCancel: () => void;
  onConfirm: (opts: { sendMessage: boolean; text: string }) => void | Promise<void>;
}

export const UncallModal: React.FC<Props> = ({ activity, athletes, dateLabel, onCancel, onConfirm }) => {
  const [text, setText] = useState(DEFAULT_UNCALL_TEXT);
  const [sendMessage, setSendMessage] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const preview = athletes[0] ? fillUncallText(text, activity, athletes[0], dateLabel) : '';

  const confirm = async () => {
    setSaving(true);
    try { await onConfirm({ sendMessage, text }); } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-stretch sm:items-center justify-center bg-black/70 backdrop-blur-sm sm:p-4" onClick={onCancel}>
      <div
        role="dialog" aria-modal="true" aria-label="Desconvocar"
        className="bg-white sm:rounded-2xl shadow-xl w-full sm:max-w-md flex flex-col overflow-hidden h-full sm:h-auto sm:max-h-[calc(100vh-2rem)]"
        style={{ maxHeight: '100dvh' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="shrink-0 p-4 border-b border-t-4 border-t-red-500 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-lg font-black text-gray-800 flex items-center gap-2"><UserMinus className="w-5 h-5 text-red-600" /> Desconvocar</h3>
            <p className="text-xs text-gray-500 truncate">{activity.title} · {dateLabel}</p>
          </div>
          <button onClick={onCancel} className="p-1 text-gray-400 hover:text-gray-600" aria-label="Fechar"><X className="w-6 h-6" /></button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          <div>
            <p className="text-xs font-black text-gray-500 uppercase mb-1">{athletes.length === 1 ? 'Atleta' : `${athletes.length} atletas`}</p>
            <div className="flex flex-wrap gap-1.5">
              {athletes.map(s => <span key={s.id} className="px-2 py-1 rounded-full bg-red-50 text-red-700 text-xs font-bold">{s.name}</span>)}
            </div>
            <p className="mt-2 text-xs text-gray-500">Sai(em) da lista do jogo, da escalação e da cobrança da taxa (se ainda não pagou).</p>
          </div>

          <label className="flex items-center gap-2 text-sm font-bold text-gray-700">
            <input type="checkbox" checked={sendMessage} onChange={e => setSendMessage(e.target.checked)} className="w-4 h-4" />
            Avisar o responsável pelo WhatsApp
          </label>

          {sendMessage && (
            <div className="space-y-2">
              <textarea
                value={text}
                onChange={e => setText(e.target.value)}
                rows={6}
                aria-label="Mensagem"
                className="w-full border border-gray-200 rounded-lg p-2 text-sm outline-none focus:ring-2 focus:ring-red-400 resize-y"
              />
              <p className="text-[11px] text-gray-400">Use {'{responsavel}'}, {'{atleta}'}, {'{jogo}'} e {'{data}'}: são trocados para cada atleta.</p>
              <div className="rounded-lg bg-green-50 border border-green-100 p-2 text-xs text-gray-700 whitespace-pre-wrap">
                <p className="font-black text-green-700 text-[10px] uppercase mb-1">Prévia</p>{preview}
              </div>
            </div>
          )}
        </div>

        <div className="shrink-0 p-3 border-t flex gap-2" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <button onClick={onCancel} className="px-4 py-3 rounded-xl bg-gray-100 text-gray-600 text-sm font-bold hover:bg-gray-200">Cancelar</button>
          <button onClick={confirm} disabled={saving || (sendMessage && !text.trim())} className="flex-1 py-3 rounded-xl bg-red-600 text-white text-sm font-black hover:bg-red-700 disabled:opacity-60">
            {saving ? 'Salvando...' : sendMessage ? 'Desconvocar e avisar' : 'Desconvocar'}
          </button>
        </div>
      </div>
    </div>
  );
};
