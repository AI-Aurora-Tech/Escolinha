import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import {
  NearbyBusiness, GeoPoint, geocodeAddress, parseLatLon, searchNearbyBusinesses, searchBusinessesByName, isAlreadyContact, PlacesApiError,
  SEGMENTS, ALL_SEGMENT_IDS, segmentLabel,
} from '../services/nearbyBusinesses';
import { X, MapPin, Loader2, Search, CheckSquare, Square, Phone, MessageCircle, Mail, Globe, AlertTriangle, Plus, Home, KeyRound } from 'lucide-react';

// Raio da busca (em metros): padrão 1 km, ajustável na tela entre 100 m e 5 km.
export const DEFAULT_RADIUS_METERS = 1000;
const MIN_RADIUS_METERS = 100;
const MAX_RADIUS_METERS = 5000;
const RADIUS_PRESETS = [500, 1000, 2000, 3000, 5000];
const RADIUS_SETTING_KEY = 'marketing_search_radius';

// Porte mínimo: o Google não informa funcionários; o total de avaliações serve de indicador
// (empresa com mais movimento tende a ter mais funcionários). Filtro aplicado sobre o resultado.
const MIN_REVIEWS_PRESETS = [0, 10, 30, 50, 100, 200];
const DEFAULT_MIN_REVIEWS = 30;
const MIN_REVIEWS_SETTING_KEY = 'marketing_min_reviews';
// v2: lista de segmentos mudou (supermercados/atacados e "Outras empresas"); começa com todos marcados.
const SEGMENTS_SETTING_KEY = 'marketing_segments_v2';

// Filtro de contato (aplicado sobre o resultado, sem nova consulta). O Google não informa
// e-mail: ele costuma estar no site da empresa, por isso "WhatsApp ou e-mail" inclui quem tem site.
type ContactFilter = 'all' | 'whatsapp' | 'whatsapp_or_email' | 'phone';
const CONTACT_FILTERS: { id: ContactFilter; label: string; hint: string }[] = [
  { id: 'all', label: 'Todas', hint: 'Mostra todas as empresas' },
  { id: 'whatsapp', label: 'Com WhatsApp', hint: 'Só empresas com celular (provável WhatsApp)' },
  { id: 'whatsapp_or_email', label: 'Com WhatsApp ou e-mail', hint: 'Celular (provável WhatsApp), e-mail ou site (onde o e-mail costuma estar)' },
  { id: 'phone', label: 'Com telefone', hint: 'Qualquer telefone (fixo ou celular)' },
];
const CONTACT_FILTER_SETTING_KEY = 'marketing_contact_filter';
const passesContact = (b: NearbyBusiness, f: ContactFilter) =>
  f === 'all' ? true
  : f === 'whatsapp' ? !!b.whatsapp
  : f === 'whatsapp_or_email' ? !!(b.whatsapp || b.email || b.website)
  : !!b.phone;

const CLUB_ADDRESS = 'Rua Roque de Mingo, 550 – Jardim Samara – São Paulo/SP – CEP 05759-290';

// Endereço do clube, em formas diferentes: usa a primeira que o mapa encontrar.
const CLUB_GEOCODE_ATTEMPTS: Record<string, string>[] = [
  { street: '550 Rua Roque de Mingo', city: 'São Paulo', state: 'SP', postalcode: '05759-290' },
  { q: 'Rua Roque de Mingo, 550, Jardim Samara, São Paulo' },
  { street: 'Rua Roque de Mingo', city: 'São Paulo', state: 'SP' },
  { postalcode: '05759-290', city: 'São Paulo' },
];
const CENTER_SETTING_KEY = 'marketing_search_center';
const GOOGLE_KEY_SETTING = 'google_places_api_key';

interface Props {
  existingContacts: { name: string; phone: string }[];
  onAdd: (items: NearbyBusiness[]) => Promise<number>; // devolve quantos foram adicionados
  onClose: () => void;
}

const kmText = (m: number) => (m / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const formatDistance = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km`);
// Endereço digitado: tenta como está e, se não achar, completando com a cidade.
const typedAddressAttempts = (text: string): Record<string, string>[] => {
  const t = text.trim();
  const attempts: Record<string, string>[] = [{ q: t }];
  if (!/s[ãa]o paulo/i.test(t)) attempts.push({ q: `${t}, São Paulo, SP` });
  return attempts;
};

// Texto mostrado como referência (pontos salvos antes desta versão não têm "address").
const centerAddressText = (c: GeoPoint) =>
  c.address || (c.label === 'Ponto ajustado manualmente' ? 'Ponto ajustado manualmente' : CLUB_ADDRESS);
const centerIsClub = (c: GeoPoint) => c.isClub ?? (!c.address && c.label !== 'Ponto ajustado manualmente');

const mapLink = (lat: number, lon: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;

export const NearbyBusinessesModal: React.FC<Props> = ({ existingContacts, onAdd, onClose }) => {
  const [center, setCenter] = useState<GeoPoint | null>(null);
  const [centerLoading, setCenterLoading] = useState(true);
  const [centerError, setCenterError] = useState<string | null>(null);
  const [editingCenter, setEditingCenter] = useState(false);
  const [centerInput, setCenterInput] = useState('');
  const [locating, setLocating] = useState(false);

  // Chave da API do Google (Places API New), guardada em app_settings.
  const [apiKey, setApiKey] = useState('');
  const [apiKeyLoaded, setApiKeyLoaded] = useState(false);
  const [editingKey, setEditingKey] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);

  const [radius, setRadius] = useState(DEFAULT_RADIUS_METERS);            // raio escolhido (ainda não buscado)
  const [radiusInput, setRadiusInput] = useState(kmText(DEFAULT_RADIUS_METERS)); // km, como digitado
  const [searchedRadius, setSearchedRadius] = useState<number | null>(null); // raio da última busca feita
  const [searching, setSearching] = useState(false);
  const [elapsed, setElapsed] = useState(0);                      // segundos de busca
  const [cachedAt, setCachedAt] = useState<number | null>(null);   // resultado veio da memória
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<NearbyBusiness[] | null>(null);
  const [ignoredCount, setIgnoredCount] = useState(0);
  const [minReviews, setMinReviews] = useState(DEFAULT_MIN_REVIEWS);
  const [contactFilter, setContactFilter] = useState<ContactFilter>('all');
  const [nameQuery, setNameQuery] = useState('');                               // nome do local (opcional)
  const [searchedName, setSearchedName] = useState('');                         // nome da última busca ('' = por segmento)
  const [segments, setSegments] = useState<string[]>(ALL_SEGMENT_IDS);          // segmentos escolhidos
  const [searchedSegments, setSearchedSegments] = useState<string[]>([]);       // segmentos da última busca
  const [lastRequests, setLastRequests] = useState<number | null>(null);        // pedidos ao Google na última busca
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);

  const saveCenter = async (p: GeoPoint) => {
    // Guarda o ponto para as próximas buscas (e para quem ajustar manualmente).
    await supabase.from('app_settings').upsert({ key: CENTER_SETTING_KEY, value: JSON.stringify(p) });
  };

  const runSearch = useCallback(async (c: GeoPoint, r: number, force = false, segs: string[] = segments, name = '') => {
    setSearchedRadius(r); setSearchedName(name);
    setSearching(true); setSearchError(null); setResults(null); setSelected(new Set()); setElapsed(0);
    const started = Date.now();
    const tick = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    try {
      const { items: found, cachedAt: fromCache, requests } = name
        ? await searchBusinessesByName(apiKey, c, r, name, { force })
        : await searchNearbyBusinesses(apiKey, c, r, segs, { force });
      if (!name) setSearchedSegments(segs); setLastRequests(requests);
      const fresh = found.filter(b => !isAlreadyContact(b, existingContacts));
      setIgnoredCount(found.length - fresh.length);
      setResults(fresh);
      setCachedAt(fromCache);
    } catch (e: any) {
      setSearchError(e?.message || 'Erro ao buscar empresas.');
      // Chave inválida ou sem permissão: abre o campo para trocar a chave.
      if (e instanceof PlacesApiError && (e.kind === 'invalid_key' || e.kind === 'permission')) { setKeyInput(''); setEditingKey(true); }
    } finally {
      clearInterval(tick);
      setSearching(false);
    }
  }, [existingContacts, apiKey, segments]);

  // Ao abrir: usa o endereço salvo (ou o do clube) e o último raio. A busca só começa
  // quando o usuário clicar em "Buscar empresas".
  // Esc fecha a janela; a página de trás não rola enquanto ela está aberta.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setCenterLoading(true);
      let c: GeoPoint | null = null;
      try {
        const { data } = await supabase.from('app_settings').select('value').eq('key', CENTER_SETTING_KEY).maybeSingle();
        if (data?.value) {
          const v = JSON.parse(data.value);
          if (typeof v?.lat === 'number' && typeof v?.lon === 'number') c = v;
        }
      } catch { /* sem ponto salvo */ }
      let r = DEFAULT_RADIUS_METERS;
      try {
        const { data } = await supabase.from('app_settings').select('value').eq('key', RADIUS_SETTING_KEY).maybeSingle();
        const saved = Number(data?.value);
        if (Number.isFinite(saved) && saved >= MIN_RADIUS_METERS && saved <= MAX_RADIUS_METERS) r = saved;
      } catch { /* usa o padrão */ }
      try {
        const { data } = await supabase.from('app_settings').select('value').eq('key', MIN_REVIEWS_SETTING_KEY).maybeSingle();
        const saved = Number(data?.value);
        if (data?.value != null && Number.isFinite(saved) && saved >= 0) setMinReviews(saved);
      } catch { /* usa o padrão */ }
      try {
        const { data } = await supabase.from('app_settings').select('value').eq('key', SEGMENTS_SETTING_KEY).maybeSingle();
        const saved = data?.value ? JSON.parse(data.value) : null;
        if (Array.isArray(saved)) {
          const valid = saved.filter((id: any) => ALL_SEGMENT_IDS.includes(id));
          if (valid.length) setSegments(valid);
        }
      } catch { /* usa todos */ }
      try {
        const { data } = await supabase.from('app_settings').select('value').eq('key', CONTACT_FILTER_SETTING_KEY).maybeSingle();
        if (CONTACT_FILTERS.some(f => f.id === data?.value)) setContactFilter(data!.value as ContactFilter);
      } catch { /* usa "Todas" */ }
      let key = '';
      try {
        const { data } = await supabase.from('app_settings').select('value').eq('key', GOOGLE_KEY_SETTING).maybeSingle();
        key = (data?.value || '').trim();
      } catch { /* sem chave */ }
      if (cancelled) return;
      setApiKey(key); setApiKeyLoaded(true); if (!key) setEditingKey(true);
      setRadius(r); setRadiusInput(kmText(r));
      if (!c) {
        const found = await geocodeAddress(CLUB_GEOCODE_ATTEMPTS);
        if (found) { c = { ...found, address: CLUB_ADDRESS, isClub: true }; void saveCenter(c); }
      }
      if (cancelled) return;
      setCenterLoading(false);
      if (!c) {
        setCenterError('Não foi possível localizar o endereço do clube no mapa. Digite o endereço de referência abaixo.');
        setCenterInput(CLUB_ADDRESS);
        setEditingCenter(true);
        return;
      }
      setCenter(c);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Novo endereço de referência: os resultados anteriores deixam de valer até a próxima busca.
  const applyCenter = async (c: GeoPoint) => {
    setCenter(c); setCenterError(null); setEditingCenter(false);
    setResults(null); setSearchError(null); setSelected(new Set()); setSearchedRadius(null);
    await saveCenter(c);
  };

  // Localiza o endereço digitado e passa a usá-lo como referência.
  const applyTypedAddress = async () => {
    const text = centerInput.trim();
    if (text.length < 5) return setCenterError('Digite o endereço com rua, número e bairro (ou CEP).');
    setLocating(true); setCenterError(null);
    // Quem colar coordenadas (ex.: do Google Maps) também é atendido.
    const coords = parseLatLon(text);
    const found = coords ? { ...coords, label: text } : await geocodeAddress(typedAddressAttempts(text));
    setLocating(false);
    if (!found) return setCenterError('Endereço não encontrado no mapa. Confira rua, número, bairro e cidade, ou tente informar o CEP.');
    await applyCenter({ ...found, address: text, isClub: false });
  };

  // Volta a usar o endereço do clube.
  const resetToClub = async () => {
    setLocating(true); setCenterError(null);
    const found = await geocodeAddress(CLUB_GEOCODE_ATTEMPTS);
    setLocating(false);
    if (!found) return setCenterError('O mapa não encontrou o endereço do clube agora. Tente novamente em instantes.');
    await applyCenter({ ...found, address: CLUB_ADDRESS, isClub: true });
  };

  const saveApiKey = async () => {
    const k = keyInput.trim();
    if (k.length < 20) return alert('Cole a chave de API completa do Google (começa com "AIza").');
    setSavingKey(true);
    const { error } = await supabase.from('app_settings').upsert({ key: GOOGLE_KEY_SETTING, value: k });
    setSavingKey(false);
    if (error) return alert(`Não foi possível salvar a chave: ${error.message}`);
    setApiKey(k); setEditingKey(false); setSearchError(null);
  };

  const parseRadiusInput = (text: string) => Math.round(Number(text.replace(',', '.')) * 1000);
  const radiusIsValid = (m: number) => Number.isFinite(m) && m >= MIN_RADIUS_METERS && m <= MAX_RADIUS_METERS;

  // Só escolhe o raio (atalho ou digitado); a busca acontece no botão "Buscar empresas".
  const selectRadius = (m: number) => { setRadius(m); setRadiusInput(kmText(m)); };
  const onRadiusTyped = (text: string) => {
    setRadiusInput(text);
    const m = parseRadiusInput(text);
    if (radiusIsValid(m)) setRadius(m);
  };

  // Inicia a busca com o raio escolhido e guarda o raio para as próximas vezes.
  const startSearch = () => {
    if (!center) return;
    if (!apiKey) { setEditingKey(true); return alert('Cadastre primeiro a chave de API do Google.'); }
    const name = nameQuery.trim();
    if (!name && segments.length === 0) return alert('Escolha pelo menos um segmento ou digite o nome do local.');
    if (name && name.length < 2) return alert('Digite pelo menos 2 letras do nome do local.');
    const m = parseRadiusInput(radiusInput);
    if (!radiusIsValid(m)) return alert(`Informe um raio entre ${kmText(MIN_RADIUS_METERS)} e ${kmText(MAX_RADIUS_METERS)} km.`);
    selectRadius(m);
    // O Supabase só executa a gravação quando o resultado é aguardado.
    void (async () => { await supabase.from('app_settings').upsert({ key: RADIUS_SETTING_KEY, value: String(m) }); })();
    void runSearch(center, m, false, segments, name);
  };

  // Filtros sobre o resultado: segmentos (só na busca por segmento), porte mínimo e contato.
  const inSegments = useMemo(() => (results || []).filter(b => searchedName || segments.includes(b.segment)), [results, segments, searchedName]);
  const bySize = useMemo(() => inSegments.filter(b => (b.ratingCount || 0) >= minReviews), [inSegments, minReviews]);
  const visible = useMemo(() => bySize.filter(b => passesContact(b, contactFilter)), [bySize, contactFilter]);
  const hiddenBySize = inSegments.length - bySize.length;
  const hiddenByContact = bySize.length - visible.length;
  const contactLabel = CONTACT_FILTERS.find(f => f.id === contactFilter)?.label.toLowerCase() || '';
  // Segmentos marcados que ainda não foram buscados (precisam de "Buscar empresas").
  const pendingSegments = results && !searchedName ? segments.filter(id => !searchedSegments.includes(id)) : [];

  const saveSegments = (list: string[]) => {
    setSegments(list);
    void (async () => { await supabase.from('app_settings').upsert({ key: SEGMENTS_SETTING_KEY, value: JSON.stringify(list) }); })();
  };
  const toggleSegment = (id: string) => saveSegments(segments.includes(id) ? segments.filter(x => x !== id) : [...segments, id]);

  const changeMinReviews = (n: number) => {
    setMinReviews(n);
    // Desmarca quem saiu da lista com o novo filtro.
    setSelected(prev => new Set([...prev].filter(id => (results || []).some(b => b.id === id && (b.ratingCount || 0) >= n && passesContact(b, contactFilter)))));
    void (async () => { await supabase.from('app_settings').upsert({ key: MIN_REVIEWS_SETTING_KEY, value: String(n) }); })();
  };

  const changeContactFilter = (f: ContactFilter) => {
    setContactFilter(f);
    setSelected(prev => new Set([...prev].filter(id => (results || []).some(b => b.id === id && (b.ratingCount || 0) >= minReviews && passesContact(b, f)))));
    void (async () => { await supabase.from('app_settings').upsert({ key: CONTACT_FILTER_SETTING_KEY, value: f }); })();
  };

  const allSelected = visible.length > 0 && visible.every(r => selected.has(r.id));
  const toggle = (id: string) => setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(visible.map(r => r.id)));

  const stats = useMemo(() => ({
    phone: visible.filter(b => b.phone).length, whatsapp: visible.filter(b => b.whatsapp).length, website: visible.filter(b => b.website).length,
  }), [visible]);

  const handleAdd = async () => {
    if (!results) return;
    const items = visible.filter(r => selected.has(r.id));
    if (items.length === 0) return;
    setAdding(true);
    const added = await onAdd(items);
    setAdding(false);
    if (added > 0) {
      setResults(prev => (prev || []).filter(r => !selected.has(r.id)));
      setSelected(new Set());
      alert(`${added} empresa(s) adicionada(s) aos contatos como possíveis patrocinadores (etapa "Novo").`);
    }
  };

  const dash = <span className="text-gray-300">—</span>;

  return (
    // Janela com altura limitada à tela: o cabeçalho (com o X) fica sempre visível e só o
    // conteúdo rola. 100dvh acompanha a barra do navegador no celular; 100vh é o reserva.
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-2 sm:p-4" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Empresas próximas" className="bg-white rounded-2xl shadow-xl w-full max-w-6xl flex flex-col overflow-hidden max-h-[calc(100vh-2rem)]" style={{ maxHeight: 'calc(100dvh - 2rem)' }}>
        <div className="shrink-0 flex justify-between items-start gap-3 px-4 sm:px-6 pt-4 sm:pt-5 pb-3 border-b bg-white">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2"><MapPin className="w-5 h-5 text-primary-600" /> Empresas próximas {!center || centerIsClub(center) ? 'do clube' : 'do endereço informado'}</h3>
            <p className="text-xs text-gray-500">Empresas que já estão nos seus contatos são ignoradas.{apiKey && !editingKey && <> · <button onClick={() => { setKeyInput(''); setEditingKey(true); }} className="underline hover:text-primary-600">trocar chave do Google</button></>}</p>
          </div>
          <button onClick={onClose} aria-label="Fechar" title="Fechar (Esc)" className="shrink-0 p-2 -m-2 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"><X className="w-6 h-6" /></button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4">

        {/* Ponto central da busca */}
        <div className="bg-gray-50 border rounded-xl p-3 mb-4 text-sm">
          {centerLoading ? (
            <p className="flex items-center gap-2 text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> Localizando o endereço no mapa...</p>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                {center && (
                  <p className="text-gray-700 break-words">
                    <Home className="w-4 h-4 inline mr-1 text-gray-400 -mt-0.5" />
                    <span className="text-gray-500">Endereço de referência:</span> <strong>{centerAddressText(center)}</strong>
                    <a href={mapLink(center.lat, center.lon)} target="_blank" rel="noreferrer" className="text-primary-600 font-bold underline ml-2 whitespace-nowrap">ver no mapa</a>
                  </p>
                )}
              </div>
              {!editingCenter && center && <button onClick={() => { setEditingCenter(true); setCenterError(null); setCenterInput(centerAddressText(center) === 'Ponto ajustado manualmente' ? '' : centerAddressText(center)); }} className="text-xs font-bold text-gray-600 hover:text-primary-600 shrink-0">Alterar endereço</button>}
            </div>
          )}
          {editingCenter && (
            <form onSubmit={e => { e.preventDefault(); void applyTypedAddress(); }} className="mt-3 space-y-2">
              <label className="block text-xs text-gray-500">Digite o endereço a partir do qual buscar as empresas (rua, número, bairro, cidade ou CEP):</label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input autoFocus className="flex-1 border rounded-lg p-2 text-sm focus:ring-2 focus:ring-primary-500 outline-none" placeholder="Ex.: Av. Carlos Lacerda, 1200 – Campo Limpo, São Paulo" value={centerInput} onChange={e => setCenterInput(e.target.value)} disabled={locating} />
                <button type="submit" disabled={locating} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-bold hover:bg-primary-700 disabled:opacity-50 flex items-center justify-center gap-1.5 whitespace-nowrap">{locating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />} Usar este endereço</button>
                {center && !centerIsClub(center) && <button type="button" onClick={() => void resetToClub()} disabled={locating} className="px-4 py-2 border rounded-lg text-sm font-bold text-gray-600 hover:bg-gray-100 whitespace-nowrap disabled:opacity-50">Voltar ao endereço do clube</button>}
                {center && <button type="button" onClick={() => { setEditingCenter(false); setCenterError(null); }} className="px-3 py-2 text-sm text-gray-500">Cancelar</button>}
              </div>
            </form>
          )}
          {centerError && <p className="mt-2 text-amber-700 flex items-start gap-1.5"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {centerError}</p>}
        </div>

        {/* Chave do Google */}
        {apiKeyLoaded && editingKey && (
          <form onSubmit={e => { e.preventDefault(); void saveApiKey(); }} className="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-4 text-sm space-y-2">
            <p className="font-bold text-amber-900 flex items-center gap-1.5"><KeyRound className="w-4 h-4" /> {apiKey ? 'Trocar a chave do Google' : 'Cadastre a chave do Google para buscar empresas'}</p>
            <ol className="text-xs text-amber-900 list-decimal pl-5 space-y-0.5">
              <li>No <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer" className="underline font-bold">Google Cloud Console</a>, crie (ou escolha) um projeto com faturamento ativo.</li>
              <li>Em "APIs e serviços", ative a <strong>Places API (New)</strong>.</li>
              <li>Em "Credenciais", crie uma <strong>chave de API</strong> e restrinja-a à Places API (New) e ao endereço deste site.</li>
              <li>Cole a chave abaixo (ela começa com "AIza").</li>
            </ol>
            <div className="flex flex-col sm:flex-row gap-2">
              <input className="flex-1 border rounded-lg p-2 text-sm font-mono focus:ring-2 focus:ring-primary-500 outline-none bg-white" placeholder="AIza..." value={keyInput} onChange={e => setKeyInput(e.target.value)} autoComplete="off" />
              <button type="submit" disabled={savingKey} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-bold hover:bg-primary-700 disabled:opacity-50 whitespace-nowrap">Salvar chave</button>
              {apiKey && <button type="button" onClick={() => setEditingKey(false)} className="px-3 py-2 text-sm text-gray-500">Cancelar</button>}
            </div>
          </form>
        )}

        {/* Raio da busca + botão Buscar */}
        <form onSubmit={e => { e.preventDefault(); startSearch(); }} className="flex flex-col lg:flex-row lg:items-center gap-3 mb-4 text-sm border rounded-xl p-3">
          <span className="font-bold text-gray-700 whitespace-nowrap">1. Escolha o raio:</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {RADIUS_PRESETS.map(m => (
              <button type="button" key={m} onClick={() => selectRadius(m)} disabled={searching} className={`px-3 py-1.5 rounded-full border text-xs font-bold disabled:opacity-50 ${radius === m && parseRadiusInput(radiusInput) === m ? 'bg-primary-600 border-primary-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>{formatDistance(m)}</button>
            ))}
            <span className="text-gray-500 text-xs ml-1">ou</span>
            <input inputMode="decimal" className="w-20 border rounded-lg px-2 py-1.5 text-sm text-right focus:ring-2 focus:ring-primary-500 outline-none" value={radiusInput} onChange={e => onRadiusTyped(e.target.value)} disabled={searching} aria-label="Raio em km" />
            <span className="text-gray-500 text-xs">km <span className="text-gray-400">(0,1 a 5)</span></span>
          </div>
          <div className="flex items-center gap-1.5 lg:flex-1 lg:max-w-xs">
            <span className="text-gray-500 text-xs whitespace-nowrap">Nome do local:</span>
            <div className="relative flex-1">
              <input className="w-full border rounded-lg pl-2 pr-7 py-1.5 text-sm focus:ring-2 focus:ring-primary-500 outline-none" placeholder="opcional, ex.: Assaí" value={nameQuery} onChange={e => setNameQuery(e.target.value)} disabled={searching} aria-label="Nome do local" />
              {nameQuery && !searching && <button type="button" onClick={() => setNameQuery('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600" aria-label="Limpar nome"><X className="w-4 h-4" /></button>}
            </div>
          </div>
          <button type="submit" disabled={searching || !center || locating || centerLoading || !apiKey} className="lg:ml-auto px-5 py-2.5 bg-primary-600 text-white rounded-lg font-bold hover:bg-primary-700 disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap">
            {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />} 2. Buscar empresas
          </button>
        </form>

        {nameQuery.trim() && (
          <p className="mb-3 -mt-2 text-xs text-gray-500">Com o nome preenchido, a busca procura esse nome no Google dentro do raio, em qualquer segmento. Deixe em branco para buscar pelos segmentos.</p>
        )}

        {/* Segmentos */}
        <div className={`flex flex-col lg:flex-row lg:items-start gap-2 mb-3 text-sm ${nameQuery.trim() ? 'opacity-50' : ''}`}>
          <span className="font-bold text-gray-700 whitespace-nowrap lg:pt-1.5">Segmentos:</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {SEGMENTS.map(sg => {
              const on = segments.includes(sg.id);
              return (
                <button type="button" key={sg.id} onClick={() => toggleSegment(sg.id)} title={sg.hint} className={`px-3 py-1.5 rounded-full border text-xs font-bold flex items-center gap-1 ${on ? 'bg-primary-50 border-primary-500 text-primary-700' : 'bg-white text-gray-500 hover:bg-gray-50'}`}>
                  {on ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />} {sg.label}
                </button>
              );
            })}
            <button type="button" onClick={() => saveSegments(segments.length === ALL_SEGMENT_IDS.length ? [] : ALL_SEGMENT_IDS)} className="px-2 py-1.5 text-xs font-bold text-gray-500 underline">
              {segments.length === ALL_SEGMENT_IDS.length ? 'Desmarcar todos' : 'Marcar todos'}
            </button>
          </div>
        </div>
        {pendingSegments.length > 0 && !searching && (
          <p className="mb-3 -mt-1 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            {pendingSegments.map(segmentLabel).join(', ')} ainda não {pendingSegments.length > 1 ? 'foram buscados' : 'foi buscado'}: clique em <strong>Buscar empresas</strong> para incluir.
          </p>
        )}

        {/* Porte mínimo (avaliações no Google) */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2 mb-4 text-sm">
          <span className="font-bold text-gray-700 whitespace-nowrap">Porte mínimo:</span>
          <div className="flex flex-wrap lg:shrink-0 items-center gap-1.5">
            {MIN_REVIEWS_PRESETS.map(n => (
              <button type="button" key={n} onClick={() => changeMinReviews(n)} className={`px-3 py-1.5 rounded-full border text-xs font-bold ${minReviews === n ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>{n === 0 ? 'Todas' : `${n}+ avaliações`}</button>
            ))}
          </div>
          <span className="text-xs text-gray-400 lg:ml-2">O Google não informa funcionários; o nº de avaliações indica o movimento da empresa. Mudar este filtro não faz nova consulta.</span>
        </div>

        {/* Contato */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2 mb-4 -mt-2 text-sm">
          <span className="font-bold text-gray-700 whitespace-nowrap">Contato:</span>
          <div className="flex flex-wrap lg:shrink-0 items-center gap-1.5">
            {CONTACT_FILTERS.map(f => (
              <button type="button" key={f.id} onClick={() => changeContactFilter(f.id)} title={f.hint} className={`px-3 py-1.5 rounded-full border text-xs font-bold ${contactFilter === f.id ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>{f.label}</button>
            ))}
          </div>
          <span className="text-xs text-gray-400 lg:ml-2">O Google não informa e-mail: "WhatsApp ou e-mail" inclui quem tem site, onde o e-mail costuma estar.</span>
        </div>

        {center && !searching && !results && !searchError && (
          <div className="py-10 text-center bg-gray-50 rounded-xl border border-dashed text-gray-500 text-sm">
            <MapPin className="w-8 h-8 mx-auto mb-2 text-gray-300" />
            Escolha o raio de distância (e, se quiser, o nome do local) e clique em <strong>Buscar empresas</strong>.
          </div>
        )}

        {searching && <div className="py-16 text-center text-gray-500"><Loader2 className="w-8 h-8 animate-spin mx-auto mb-2" /> Buscando empresas próximas...<p className="text-xs text-gray-400 mt-1">{elapsed > 0 ? `${elapsed} s · ` : ''}consultando o Google Maps</p></div>}

        {searchError && !searching && (
          <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span>{searchError}</span>
            {center && <button onClick={() => void runSearch(center, searchedRadius ?? radius, true, segments, searchedName)} className="font-bold underline shrink-0">Tentar novamente</button>}
          </div>
        )}

        {results && !searching && (
          <>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 mb-3 text-sm">
              <p className="text-gray-600">
                <strong className="text-gray-900">{visible.length}</strong> empresa(s) nova(s) encontrada(s){searchedName && <> com o nome <strong>"{searchedName}"</strong></>}{searchedRadius != null && <> num raio de <strong>{formatDistance(searchedRadius)}</strong></>}
                {hiddenBySize > 0 && <> · <strong>{hiddenBySize}</strong> com menos de {minReviews} avaliações ocultada(s) pelo porte mínimo</>}
                {hiddenByContact > 0 && <> · <strong>{hiddenByContact}</strong> ocultada(s) pelo filtro de contato</>}
                {ignoredCount > 0 && <> · <strong>{ignoredCount}</strong> já estava(m) nos contatos e foi(ram) ignorada(s)</>}
                {visible.length > 0 && <span className="text-gray-400"> · com telefone: {stats.phone} · celular: {stats.whatsapp} · com site: {stats.website}</span>}
                {!cachedAt && lastRequests != null && lastRequests > 0 && (
                  <span className="block text-xs text-gray-400 mt-0.5">Esta busca usou {lastRequests} consulta(s) ao Google.</span>
                )}
                {cachedAt && center && (
                  <span className="block text-xs text-gray-400 mt-0.5">
                    Resultado guardado da busca de {new Date(cachedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} (sem custo).{' '}
                    <button onClick={() => void runSearch(center, searchedRadius ?? radius, true, segments, searchedName)} className="text-primary-600 font-bold underline">Buscar de novo no Google</button>
                  </span>
                )}
              </p>
              <div className="flex flex-wrap gap-2 md:shrink-0">
                <button onClick={() => void handleAdd()} disabled={selected.size === 0 || adding} className="flex-1 md:flex-none justify-center px-4 py-2 bg-primary-600 text-white rounded-lg font-bold hover:bg-primary-700 disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap">
                  {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Adicionar {selected.size > 0 ? selected.size : ''} aos contatos
                </button>
              </div>
            </div>

            {visible.length === 0 ? (
              <div className="py-12 text-center bg-gray-50 rounded-xl border border-dashed text-gray-400">
                <p className="font-medium">{
                  hiddenByContact > 0 ? `Nenhuma empresa ${contactLabel}. Escolha "Todas" em Contato para ver as ${hiddenByContact} encontradas.`
                  : hiddenBySize > 0 ? `Nenhuma empresa com ${minReviews} ou mais avaliações. Diminua o porte mínimo para ver as ${hiddenBySize} encontradas.`
                  : searchedName ? `Nenhuma empresa nova com o nome "${searchedName}" neste raio.`
                  : 'Nenhuma empresa nova encontrada neste raio.'}</p>
              </div>
            ) : (
              <div className="border rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm min-w-[900px]">
                    <thead className="bg-gray-50">
                      <tr className="text-left text-xs font-bold text-gray-500 uppercase">
                        <th className="p-3 w-10"><button onClick={toggleAll}>{allSelected ? <CheckSquare className="w-5 h-5 text-primary-600" /> : <Square className="w-5 h-5 text-gray-300" />}</button></th>
                        <th className="p-3">Nome da empresa</th>
                        <th className="p-3">Endereço</th>
                        <th className="p-3">Telefone</th>
                        <th className="p-3">WhatsApp</th>
                        <th className="p-3">E-mail</th>
                        <th className="p-3 text-right">Distância</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {visible.map(b => (
                        <tr key={b.id} onClick={() => toggle(b.id)} className={`cursor-pointer ${selected.has(b.id) ? 'bg-primary-50' : 'hover:bg-gray-50'}`}>
                          <td className="p-3">{selected.has(b.id) ? <CheckSquare className="w-5 h-5 text-primary-600" /> : <Square className="w-5 h-5 text-gray-300" />}</td>
                          <td className="p-3">
                            <p className="font-bold text-gray-900">{b.name}</p>
                            <p className="text-xs text-gray-500">{[b.category, segmentLabel(b.segment)].filter(Boolean).join(' · ')}</p>
                            <p className="text-xs text-amber-600 font-medium">{b.ratingCount > 0 ? <>★ {b.rating != null ? b.rating.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : '–'} · {b.ratingCount.toLocaleString('pt-BR')} avaliações</> : <span className="text-gray-400">sem avaliações</span>}</p>
                            {b.website && <a href={/^https?:/i.test(b.website) ? b.website : `https://${b.website}`} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="text-xs text-primary-600 flex items-center gap-1 truncate max-w-[220px]"><Globe className="w-3 h-3" /> {b.website.replace(/^https?:\/\//, '')}</a>}
                          </td>
                          <td className="p-3 text-gray-600">{b.address || dash}</td>
                          <td className="p-3 text-gray-700 whitespace-nowrap">{b.phone ? <span className="flex items-center gap-1"><Phone className="w-3.5 h-3.5 text-gray-400" /> {b.phone}</span> : dash}</td>
                          <td className="p-3 text-gray-700 whitespace-nowrap">{b.whatsapp ? (
                            <span className="flex flex-col">
                              <span className="flex items-center gap-1"><MessageCircle className="w-3.5 h-3.5 text-green-600" /> {b.whatsapp}</span>
                              {b.whatsappIsGuess && <span className="text-[10px] text-gray-400">celular (provável WhatsApp)</span>}
                            </span>
                          ) : dash}</td>
                          <td className="p-3 text-gray-700">{b.email ? <a href={`mailto:${b.email}`} onClick={e => e.stopPropagation()} className="flex items-center gap-1 text-primary-700 break-all"><Mail className="w-3.5 h-3.5 text-gray-400 shrink-0" /> {b.email}</a> : dash}</td>
                          <td className="p-3 text-right text-gray-500 whitespace-nowrap">{formatDistance(b.distanceMeters)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <p className="text-xs text-gray-400 mt-3">
              Dados do Google Maps. O Google não informa e-mail nem WhatsApp: celulares aparecem como "provável WhatsApp", e o e-mail pode ser obtido no site da empresa.
              Cada segmento usa 1 consulta da cota do Google (Supermercados, hiper e atacados usa de 4 a 7, pois também busca por texto) e a busca por nome usa de 1 a 3; buscas repetidas no mesmo endereço e raio nas últimas 24 h não geram custo.
            </p>
          </>
        )}
        </div>
      </div>
    </div>
  );
};
