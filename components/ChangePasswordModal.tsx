import React, { useState } from 'react';
import { X, KeyRound, Loader2, Eye, EyeOff, CheckCircle2 } from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import { User } from '../types';

const MIN_LENGTH = 6;

interface Props {
  currentUser: User;
  onClose: () => void;
}

// Troca de senha do próprio usuário logado (administrador ou professor).
// Confere a senha atual no banco antes de gravar a nova.
export const ChangePasswordModal: React.FC<Props> = ({ currentUser, onClose }) => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!current) return setError('Digite a senha atual.');
    if (next.length < MIN_LENGTH) return setError(`A nova senha precisa ter pelo menos ${MIN_LENGTH} caracteres.`);
    if (next !== confirm) return setError('A confirmação não confere com a nova senha.');
    if (next === current) return setError('A nova senha precisa ser diferente da atual.');

    setSaving(true);
    try {
      const { data, error: checkError } = await supabase
        .from('app_users').select('id').eq('id', currentUser.id).eq('password', current).maybeSingle();
      if (checkError) throw checkError;
      if (!data) { setError('Senha atual incorreta.'); return; }

      const { error: updateError } = await supabase.from('app_users').update({ password: next }).eq('id', currentUser.id);
      if (updateError) throw updateError;
      setDone(true);
    } catch {
      setError('Não foi possível trocar a senha agora. Tente novamente.');
    } finally {
      setSaving(false);
    }
  };

  const inputClass = 'w-full border rounded-lg p-2.5 pr-10 text-sm focus:ring-2 focus:ring-primary-500 outline-none';
  const type = show ? 'text' : 'password';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 text-gray-900">
        <div className="flex justify-between items-start mb-4 border-b pb-3">
          <div>
            <h3 className="text-lg font-bold flex items-center gap-2"><KeyRound className="w-5 h-5 text-primary-600" /> Alterar minha senha</h3>
            <p className="text-xs text-gray-500">{currentUser.name}{currentUser.email ? ` · ${currentUser.email}` : ''}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Fechar"><X className="w-5 h-5" /></button>
        </div>

        {done ? (
          <div className="text-center py-4">
            <CheckCircle2 className="w-12 h-12 text-green-600 mx-auto mb-2" />
            <p className="font-bold">Senha alterada com sucesso!</p>
            <p className="text-sm text-gray-500 mt-1">Use a nova senha no próximo acesso.</p>
            <button onClick={onClose} className="mt-5 w-full py-2.5 bg-primary-600 text-white rounded-lg font-bold hover:bg-primary-700">Fechar</button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Senha atual</label>
              <div className="relative">
                <input autoFocus type={type} className={inputClass} value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" />
                <button type="button" onClick={() => setShow(s => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600" aria-label={show ? 'Ocultar senhas' : 'Mostrar senhas'}>
                  {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Nova senha <span className="text-gray-400 font-normal">(mínimo {MIN_LENGTH} caracteres)</span></label>
              <input type={type} className={inputClass} value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Confirmar nova senha</label>
              <input type={type} className={inputClass} value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" />
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={onClose} className="flex-1 py-2.5 border rounded-lg font-bold text-gray-600 hover:bg-gray-50">Cancelar</button>
              <button type="submit" disabled={saving} className="flex-1 py-2.5 bg-primary-600 text-white rounded-lg font-bold hover:bg-primary-700 disabled:opacity-50 flex items-center justify-center gap-2">
                {saving && <Loader2 className="w-4 h-4 animate-spin" />} Salvar nova senha
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
