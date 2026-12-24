import type { ReviewRow } from "../../shared/types";
import ReadView from "./ReadView";
import ReadingAnalytics from "./ReadingAnalytics";
import WritingStudio, { type WritingLaunchRequest } from "./WritingStudio";
import "./writingStudio.css";

export type ReadSubTab = "timeline" | "calendar" | "stats" | "writing";

interface Props {
  subTab: ReadSubTab;
  onSubTab: (tab: ReadSubTab) => void;
  ver: number;
  nas: boolean;
  detailOpen: boolean;
  readingFeatures: boolean;
  canRecordReading: boolean;
  canMaintain: boolean;
  canManageLibrary: boolean;
  reviews: ReviewRow[];
  reviewQuery: string;
  statsPresetMonth?: string | null;
  onStatsPresetConsumed?: () => void;
  writingLaunch?: WritingLaunchRequest | null;
  onWritingLaunchConsumed?: () => void;
  onBack?: () => void;
  backLabel?: string;
  saveBeforeFinish?: React.MutableRefObject<(() => Promise<boolean>) | undefined>;
  restorePosition?: { current: { id: string; position?: number } | undefined };
  dirInfo?: { dir: string; exist: boolean; files: number } | null;
  onRefreshDir?: () => void;
  onPickBook: (bookId: string) => void;
  onGotoBook: (bookId: string) => void;
  onChanged: () => void;
  onSay: (msg: string) => void;
  onOpenExtras: (kind: "next" | "annual") => void;
  viewPrefsGen: number;
}

const TABS: { id: ReadSubTab; label: string }[] = [
  { id: "timeline", label: "时间线" },
  { id: "calendar", label: "日历" },
  { id: "stats", label: "统计" },
  { id: "writing", label: "笔记与书评" }
];

export default function ReadingWorkspace({
  subTab,
  onSubTab,
  ver,
  nas,
  detailOpen,
  readingFeatures,
  canRecordReading,
  canMaintain,
  canManageLibrary,
  reviews,
  reviewQuery,
  statsPresetMonth,
  onStatsPresetConsumed,
  writingLaunch,
  onWritingLaunchConsumed,
  onBack,
  backLabel,
  saveBeforeFinish,
  restorePosition,
  dirInfo,
  onRefreshDir,
  onPickBook,
  onGotoBook,
  onChanged,
  onSay,
  onOpenExtras,
  viewPrefsGen
}: Props) {
  return (
    <div className="ws-workspace">
      <nav className="ws-subnav" aria-label="阅读记录页签">
        <div className="ws-subnav-tabs">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={"ws-subnav-tab" + (subTab === tab.id ? " on" : "")}
              aria-current={subTab === tab.id ? "page" : undefined}
              onClick={() => onSubTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {readingFeatures ? (
          <div className="ws-subnav-actions">
            <button type="button" className="mini" onClick={() => onOpenExtras("next")}>下一本</button>
            <button type="button" className="mini" onClick={() => onOpenExtras("annual")}>年度回顾</button>
          </div>
        ) : null}
      </nav>

      {subTab === "stats" ? (
        <ReadingAnalytics
          ver={ver}
          detailOpen={detailOpen}
          presetMonth={statsPresetMonth}
          onPresetConsumed={onStatsPresetConsumed}
          onPickBook={onPickBook}
        />
      ) : subTab === "writing" ? (
        <WritingStudio
          key={`ws-${viewPrefsGen}`}
          ver={ver}
          reviews={reviews}
          q={reviewQuery}
          launchRequest={writingLaunch}
          onLaunchConsumed={onWritingLaunchConsumed}
          onBack={onBack}
          backLabel={backLabel}
          onGoto={onGotoBook}
          onOpenBook={onPickBook}
          onChanged={onChanged}
          onSay={onSay}
          saveBeforeFinish={saveBeforeFinish}
          restorePosition={restorePosition}
          dirInfo={dirInfo}
          onRefreshDir={onRefreshDir}
          readOnly={!canMaintain}
          canWriteNotes={canRecordReading}
          canManageLibrary={canManageLibrary}
          nas={nas}
        />
      ) : (
        <ReadView
          key={`rv-${viewPrefsGen}`}
          embedded
          externalMode={subTab === "calendar" ? "calendar" : "timeline"}
          ver={ver}
          nas={nas}
          onPick={onPickBook}
          detailOpen={detailOpen}
          readingFeatures={readingFeatures}
          canRecordReading={canRecordReading}
          onSaved={onChanged}
        />
      )}
    </div>
  );
}
