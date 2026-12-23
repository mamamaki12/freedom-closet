import {
  Cloud,
  Settings,
  Shirt,
  ShoppingBag,
  Smartphone,
  Sparkles,
  LogOut,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createAI, type AISettings } from './ai';
import { useBackToClose } from './components/back';
import { ConfirmDialog } from './components/ConfirmDialog';
import { errorMessage } from './components/common';
import { ICON } from './components/icons';
import type { BodyScan } from './body/types';
import { shortLabel } from './domain/colors';
import { needsCut } from './domain/look';
import type { Profile } from './domain/profile';
import type { Feedback, Garment, Outfit, WearRecord } from './domain/types';
import { dayKey } from './domain/wear';
import { requestPersistentStorage } from './pwa';
import { AddGarments } from './screens/AddGarments';
import { BodyScanScreen } from './screens/BodyScanScreen';
import { ClosetScreen } from './screens/ClosetScreen';
import { EditGarment } from './screens/EditGarment';
import { OutfitScreen } from './screens/OutfitScreen';
import { BackupPanel, exportBackup, restoreMessage } from './screens/BackupPanel';
import { SettingsScreen } from './screens/SettingsScreen';
import { ShopScreen } from './screens/ShopScreen';
import { lookPhotoFinder } from './shop/lookPhotos';
import { addRecord, updateFinal } from './storage/analysisLog';
import { mergeProfile } from './storage/backup';
import {
  backupReminder,
  loadBackupSnooze,
  loadLastBackup,
  saveLastBackup,
  snoozeBackupReminder,
} from './storage/backupReminder';
import * as db from './storage/db';
import { loadBodyScan, saveBodyScan } from './storage/bodyScan';
import { loadProfile, saveProfile } from './storage/profile';
import { loadAISettings, saveAISettings } from './storage/settings';

type Tab = 'closet' | 'outfit' | 'shop' | 'settings';
const TABS: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: 'closet', label: 'クローゼット', icon: Shirt },
  { id: 'outfit', label: 'コーデ', icon: Sparkles },
  { id: 'shop', label: '買い足し', icon: ShoppingBag },
  { id: 'settings', label: '設定', icon: Settings },
];

/** タブの上にかぶせて開く画面 */
type Sheet =
  | { kind: 'add'; files?: File[] }
  | { kind: 'edit'; garment: Garment }
  | { kind: 'body-scan' }
  | null;

export function App() {
  const [tab, setTab] = useState<Tab>('closet');
  const [garments, setGarments] = useState<Garment[]>([]);
  /** 保存データを読み終えたか（読む前に「まずは服を登録しましょう」が一瞬出ないように） */
  const [loaded, setLoaded] = useState(false);
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [wears, setWears] = useState<WearRecord[]>([]);
  const [sheet, setSheet] = useState<Sheet>(null);
  /** 「この服でコーデ」で選んだ服。変わるたびにコーデ画面を作り直す */
  const [styleWith, setStyleWith] = useState<{ ids: string[]; n: number }>({ ids: [], n: 0 });
  const [settings, setSettings] = useState<AISettings>(loadAISettings);
  const [profile, setProfile] = useState<Profile>(loadProfile);
  /** 体の写真から作った体型（数字だけ）。外には送らない */
  const [bodyScan, setBodyScan] = useState<BodyScan | undefined>(loadBodyScan);
  const [notice, setNotice] = useState<string>();
  /** 今日の日付。開いたまま日をまたいだら、もどってきたときに変える（昨日の気温・着た記録・案が残らないように） */
  const [day, setDay] = useState(() => dayKey(new Date()));
  useEffect(() => {
    const check = () => setDay(dayKey(new Date()));
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  /** かぶせた画面に、離れると消えるもの（登録中の写真・直しかけの内容）があるときの確認の文 */
  const unsaved = useRef<string>(undefined);
  const setUnsaved = useCallback((message?: string) => void (unsaved.current = message), []);
  /** 画面を離れてよいか聞いているところ */
  const [leaving, setLeaving] = useState<{ message: string; go: () => void }>();
  /** いま登録した服の id。クローゼットの一番上にまとめて見せ、ほかのタブへ移ったら忘れる */
  const [justAdded, setJustAdded] = useState<string[]>([]);
  /** 消した服を元に戻せるよう、少しの間だけ覚えておく */
  const [undo, setUndo] = useState<{ garment: Garment; label: string }>();
  const [lastBackupAt, setLastBackupAt] = useState(loadLastBackup);
  const [backupSnooze, setBackupSnooze] = useState(loadBackupSnooze);

  const ai = useMemo(
    () =>
      createAI(settings, (e) =>
        setNotice(`Claudeにつながらなかったので端末内AIで続けました（${errorMessage(e)}）`),
      ),
    [settings],
  );

  const reload = useCallback(async () => {
    const [g, f, w] = await Promise.all([db.listGarments(), db.listFeedback(), db.listWear()]);
    setGarments(g);
    setFeedback(f);
    setWears(w);
  }, []);

  useEffect(() => {
    reload()
      .catch((e) => setNotice(`保存データを読み込めませんでした（${errorMessage(e)}）`))
      .finally(() => setLoaded(true));
  }, [reload]);

  // 袖と丈を写真から見る前に登録した服（と、名前を直した服）は、手の空いたときに見ておく。
  // 画面を開いて直しているあいだは止める（直した内容を古い内容で上書きしないように）
  useEffect(() => {
    if (sheet) return;
    const left = garments.filter(needsCut);
    if (left.length === 0) return;
    let alive = true;
    const t = setTimeout(async () => {
      let changed = false;
      for (const g of left) {
        const cut = await ai.guessCut?.(g.photo, g).catch(() => undefined);
        if (!alive) return;
        // モデルがまだ端末にない・動かせないときは、次に開いたときに
        if (!cut) break;
        await db.saveGarment({ ...g, sleeve: cut.sleeve, length: g.length ?? cut.length });
        changed = true;
      }
      if (alive && changed) await reload();
    }, 1500);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [garments, sheet, ai, reload]);

  // 似た着こなし写真の検索にも、中継サーバーの合言葉を使う
  useEffect(() => lookPhotoFinder.setAccessCode(settings.accessCode), [settings.accessCode]);

  // 「元に戻す」は少しのあいだだけ出す
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(undefined), 15_000);
    return () => clearTimeout(t);
  }, [undo]);

  // 「元に戻す」の帯の高さぶん、右下の丸いボタンや保存のバーを上にずらす（文字が2行になっても重ならないように）
  const undoBarRef = useRef<HTMLDivElement>(null);
  const [undoLift, setUndoLift] = useState(0);
  useLayoutEffect(() => {
    const el = undoBarRef.current;
    if (!undo || !el) return setUndoLift(0);
    const measure = () => setUndoLift(Math.ceil(el.getBoundingClientRect().height) + 8);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [undo]);

  // 画面を移ったら上から見せる。クローゼットと設定は、かぶせた画面を閉じたときなどに、見ていた位置へ戻す
  const view = sheet?.kind ?? tab;
  const scrollOf = useRef<Record<string, number>>({});
  useLayoutEffect(() => {
    const keep = view === 'closet' || view === 'settings';
    window.scrollTo(0, (keep && scrollOf.current[view]) || 0);
    if (!keep) return;
    const save = () => void (scrollOf.current[view] = window.scrollY);
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, [view]);
  /** クローゼットの一番上（お知らせや「いま登録した服」）を見せる */
  const showClosetTop = () => {
    scrollOf.current.closet = 0;
    setSheet(null);
    setTab('closet');
  };

  // 端末の「戻る」：かぶせた画面 → クローゼット → アプリの外、の順にもどる
  useBackToClose(tab !== 'closet', () => moveTab('closet'));
  useBackToClose(!!sheet, () => leaveSheet(() => setSheet(null)));

  /** かぶせた画面から離れる。消えてしまうものがあれば、先に確かめる */
  const leaveSheet = (go: () => void) => {
    if (sheet && unsaved.current) setLeaving({ message: unsaved.current, go });
    else go();
  };

  const backupData = { garments, feedback, wears, profile, bodyScan };
  const reminder = backupReminder(garments, lastBackupAt, backupSnooze);
  const markBackedUp = (at = Date.now()) => setLastBackupAt(saveLastBackup(at));
  const backupNow = async () => {
    try {
      setNotice(await exportBackup(backupData));
      markBackedUp();
    } catch (e) {
      setNotice(`書き出せませんでした（${errorMessage(e)}）`);
    }
  };

  // 「この服でコーデ」：その服を「使いたい服」に入れてコーデ画面を開く
  const styleWithGarment = (g: Garment) => {
    setStyleWith((cur) => ({ ids: [g.id], n: cur.n + 1 }));
    moveTab('outfit');
  };

  // 下のタブなどで画面を移ったら、上のお知らせの帯は消す（コーデ画面の上に「登録しました」が残らないように）。
  // クローゼットから離れたら、「いま登録した服」のまとめも消す
  const moveTab = (t: Tab) => {
    if (t === tab && !sheet) return;
    setSheet(null);
    setTab(t);
    setNotice(undefined);
    // 「この服でコーデ」の服は、コーデ画面を離れたら忘れる（外したあとに、また入っていないように）
    if (t !== 'outfit') setStyleWith((cur) => ({ ...cur, ids: [] }));
    if (t !== 'closet') setJustAdded([]);
  };

  // 「今日はこれ」。1日1件で、同じ日にもう一度押したら上書き、null なら取り消し
  const wearToday = async (o: Outfit | null) => {
    const at = new Date();
    try {
      if (o)
        await db.saveWear({
          day: dayKey(at),
          garmentIds: o.garmentIds,
          outfitKey: o.key,
          at: at.getTime(),
        });
      else await db.deleteWear(dayKey(at));
      await reload();
    } catch (e) {
      setNotice(`記録できませんでした（${errorMessage(e)}）`);
    }
  };

  return (
    <div
      className="app"
      style={undoLift ? ({ '--undo-lift': `${undoLift}px` } as CSSProperties) : undefined}
    >
      <header className="top">
        <h1>
          洋服選びからの
          <wbr />
          解放
        </h1>
        <span className="badge with-icon">
          {ai.id === 'claude' ? (
            <Cloud size={14} aria-hidden />
          ) : (
            <Smartphone size={14} aria-hidden />
          )}
          {ai.label}
        </span>
      </header>

      {notice && (
        <div className="notice" role="status">
          {notice}
          <button
            className="icon-btn"
            onClick={() => setNotice(undefined)}
            aria-label="閉じる"
            title="閉じる"
          >
            <X {...ICON} />
          </button>
        </div>
      )}
      <main>
        {/* ほかの画面を見ている間も残しておき、もどったときに絞り込みと見ていた位置をそのままにする */}
        <div hidden={view !== 'closet' || !loaded}>
          <ClosetScreen
            garments={garments}
            wears={wears}
            onAdd={(files) => {
              setJustAdded([]);
              setSheet({ kind: 'add', files });
            }}
            onEdit={(garment) => setSheet({ kind: 'edit', garment })}
            onStyle={styleWithGarment}
            justAdded={justAdded}
            onClearJustAdded={() => setJustAdded([])}
            setupNote={ai.setupNote?.()}
            backupReminder={reminder}
            onBackupNow={backupNow}
            onSnoozeBackup={() => setBackupSnooze(snoozeBackupReminder())}
          />
        </div>
        {sheet?.kind === 'add' ? (
          <AddGarments
            ai={ai}
            profile={profile}
            initialFiles={sheet.files}
            onSave={async (g, analysis) => {
              await db.saveGarment(g);
              setJustAdded((cur) => [...cur, g.id]);
              // 服が入ったら、ブラウザに長期保存をもう一度お願いする（使い始めてからのほうが認められやすい）
              void requestPersistentStorage();
              if (analysis) {
                // 判定の記録（検証用）。記録に失敗しても登録は続ける
                await addRecord({
                  id: g.id,
                  at: Date.now(),
                  provider: ai.id,
                  elapsedMs: analysis.elapsedMs,
                  predicted: {
                    category: analysis.result.category,
                    subType: analysis.result.subType,
                    color: analysis.result.color,
                    confidence: analysis.result.confidence,
                  },
                  final: { category: g.category, subType: g.subType, color: g.color },
                }).catch(() => undefined);
              }
              await reload();
            }}
            onEdit={(garment) => leaveSheet(() => setSheet({ kind: 'edit', garment }))}
            onUnsaved={setUnsaved}
            // 登録した服は、クローゼットの一番上の「いま登録した服」で見せる（帯は出さない）
            onDone={() => leaveSheet(showClosetTop)}
          />
        ) : sheet?.kind === 'edit' ? (
          <EditGarment
            key={sheet.garment.id}
            garment={sheet.garment}
            wears={wears}
            onUnsaved={setUnsaved}
            onClose={() => leaveSheet(() => setSheet(null))}
            onSave={async (g) => {
              await db.saveGarment(g);
              // 直した値を判定の記録に反映する（検証用）
              await updateFinal(g.id, {
                category: g.category,
                subType: g.subType,
                color: g.color,
              }).catch(() => undefined);
              await reload();
              setSheet(null);
            }}
            onDelete={async () => {
              const deleted = sheet.garment;
              await db.deleteGarment(deleted.id);
              await reload();
              setSheet(null);
              setUndo({ garment: deleted, label: shortLabel(deleted) });
            }}
            onStyle={() => leaveSheet(() => styleWithGarment(sheet.garment))}
          />
        ) : sheet?.kind === 'body-scan' ? (
          <BodyScanScreen
            profile={profile}
            onUnsaved={setUnsaved}
            onClose={() => leaveSheet(() => setSheet(null))}
            onSave={(scan) => {
              setBodyScan(scan);
              saveBodyScan(scan);
              setSheet(null);
            }}
          />
        ) : tab === 'outfit' ? (
          <OutfitScreen
            key={`${day}-${styleWith.n}`}
            ai={ai}
            profile={profile}
            bodyScan={bodyScan}
            initialMustInclude={styleWith.ids}
            onGoCloset={() => moveTab('closet')}
            garments={garments}
            feedback={feedback}
            wears={wears}
            onWear={wearToday}
            onFeedback={async (f) => {
              const current = feedback.find((x) => x.outfitKey === f.outfitKey);
              // 同じ評価をもう一度押したら取り消す
              try {
                if (current && current.liked === f.liked) await db.deleteFeedback(f.outfitKey);
                else await db.saveFeedback(f);
                await reload();
              } catch (e) {
                setNotice(`記録できませんでした（${errorMessage(e)}）`);
              }
            }}
          />
        ) : tab === 'shop' ? (
          <ShopScreen
            ai={ai}
            garments={garments}
            feedback={feedback}
            profile={profile}
            onGoSettings={() => moveTab('settings')}
          />
        ) : tab === 'settings' ? (
          <SettingsScreen
            profile={profile}
            bodyScan={bodyScan}
            onScanBody={() => setSheet({ kind: 'body-scan' })}
            onDeleteBodyScan={() => {
              setBodyScan(undefined);
              saveBodyScan(undefined);
            }}
            onProfileChange={(p) => {
              setProfile(p);
              saveProfile(p);
            }}
            settings={settings}
            onChange={(s) => {
              setSettings(s);
              saveAISettings(s);
            }}
          >
            <BackupPanel
              data={backupData}
              lastBackupAt={lastBackupAt}
              onExported={() => markBackedUp()}
              onImported={async (restored) => {
                await reload();
                const merged = mergeProfile(profile, restored.profile);
                setProfile(merged);
                saveProfile(merged);
                if (!bodyScan && restored.bodyScan) {
                  setBodyScan(restored.bodyScan);
                  saveBodyScan(restored.bodyScan);
                }
                markBackedUp(restored.exportedAt);
                // 戻した服をすぐ見られるよう、クローゼットに移って知らせる
                setNotice(restoreMessage(restored));
                showClosetTop();
              }}
            />
          </SettingsScreen>
        ) : null}
      </main>

      {/* 消したあとの「元に戻す」。下のタブのすぐ上に出す（読み上げには下の文で伝える） */}
      <p className="sr-only" role="status">
        {undo ? `「${undo.label}」を削除しました。画面の下の「元に戻す」で戻せます。` : ''}
      </p>
      {undo && (
        <div className="undo-bar" ref={undoBarRef}>
          <span className="grow">「{undo.label}」を削除</span>
          <button
            className="btn small"
            title="元に戻す"
            onClick={async () => {
              const { garment } = undo;
              setUndo(undefined);
              try {
                await db.saveGarment(garment);
                await reload();
              } catch (e) {
                setNotice(`元に戻せませんでした（${errorMessage(e)}）`);
              }
            }}
          >
            <Undo2 {...ICON} />
            元に戻す
          </button>
          <button
            className="icon-btn"
            onClick={() => setUndo(undefined)}
            aria-label="閉じる"
            title="閉じる"
          >
            <X {...ICON} />
          </button>
        </div>
      )}

      {leaving && (
        <ConfirmDialog
          title="この画面を離れますか？"
          confirmLabel="離れる"
          confirmIcon={<LogOut {...ICON} />}
          onConfirm={() => {
            setLeaving(undefined);
            leaving.go();
          }}
          onCancel={() => setLeaving(undefined)}
        >
          <p>{leaving.message}</p>
        </ConfirmDialog>
      )}

      <nav className="tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={tab === t.id && !sheet ? 'on' : ''}
            aria-current={tab === t.id && !sheet ? 'page' : undefined}
            onClick={() => leaveSheet(() => moveTab(t.id))}
          >
            <t.icon size={24} strokeWidth={tab === t.id && !sheet ? 2.2 : 1.8} aria-hidden />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
