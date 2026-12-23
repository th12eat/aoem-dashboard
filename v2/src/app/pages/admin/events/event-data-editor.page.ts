import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { EventService } from '@core/services/event.service';
import { EventImageService } from '@core/services/event-image.service';
import { MapStateStore } from '@core/services/map-state.store';
import { EventRegistryService } from '@core/services/event-registry.service';
import { ClockService } from '@core/services/clock.service';
import { ServerRosterService, type RosterAllianceEntry } from '@core/services/server-roster.service';
import { deriveMapView } from '@core/services/derive-map-view';
import { isSectionMissing, type DataSection } from '@core/services/event-data-status';
import { deriveEndDate, kingdomCount } from '@shared/utils/kvk-schedule';
import { CORNER_NAMES, cornerColor, fmtServer, ourServerNumber, serverNumber } from '@shared/utils/corners';
import { rankByDesc, relationNote } from '@shared/utils/derive-ranks';
import { mergeScoutingCsv, type ScoutServer } from '@shared/utils/scouting-csv';
import { reconcileStage } from '@shared/utils/stage-reconcile';
import { parseGameNumber, parseToMillions, parseToBillions, parseToUnit, formatMillions } from '@shared/utils/numeric';
import type { AllianceHoldings } from '@shared/models/map.model';
import type { Kingdom } from '@shared/models/event-data.model';
import { EditableGridComponent, type GridColumn, type GridRow } from './sections/editable-grid.component';
import { MapEditorPage } from '../map-editor/map-editor.page';
import {
  IcInvasionMapComponent,
  type IcAlliance,
  type IcTool,
} from '@shared/components/ic-invasion-map/ic-invasion-map.component';
import { ImportInfoComponent, type ImportColumn } from '@shared/components/import-info/import-info.component';
import {
  emptyInvasionPlan,
  invasionAllianceColor,
  type InvasionPlan,
  type InvasionSide,
} from '@shared/models/invasion-plan.model';
import { IMPERIAL_CITY_GEOMETRY } from '../../../configs/imperial-city.geo';
import { blessStepTree, blessSetNode } from '@shared/models/behemoth-blessings';

interface SectionDef {
  id: DataSection | 'kingdomPoints' | 'map' | 'invasionPlan' | 'blessings' | 'atkDef' | 'achievements' | 'chaosRift';
  label: string;
  missingKey?: DataSection;
}

type Doc = Record<string, unknown>;

/** 1v1 side colours (match the v1.0 TME tug + the dashboard tables). */
const US_BLUE = '#5b8def';
const OPP_RED = '#f87171';
const US_BLUE_RGB = '91,141,239';
const OPP_RED_RGB = '248,113,113';

/** A server as defined on the Event Setup page (the single source downstream
 * tabs derive from). */
interface SetupServer {
  num: number; // bare server number (8)
  corner: string; // North/East/South/West
  alliances: string[]; // tags
}

/**
 * Admin data-entry editor at /admin/:slug/data/:date. Most fields are DERIVED
 * (end date from the event type; colors from corner; ranks from points; server
 * names/tags from Event Setup) — only genuinely-entered values are editable.
 * The map editor is embedded inline. Saves the whole doc to event_data.
 */
@Component({
  selector: 'app-event-data-editor',
  imports: [RouterLink, EditableGridComponent, MapEditorPage, IcInvasionMapComponent, ImportInfoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="de-bar">
      <a routerLink="/admin" class="de-back">← Admin</a>
      <strong class="de-title">Edit data — {{ fmtServer(ourNum, 'full') }} · {{ slug() }} · {{ date() }}</strong>
      <span class="de-spacer"></span>
      <button type="button" class="de-save" (click)="save()" [disabled]="!occId() || saving()">
        {{ saving() ? 'Saving…' : '☁ Save' }}
      </button>
    </div>
    @if (saveMsg()) {
      <p class="de-msg" [class.err]="saveErr()">{{ saveMsg() }}</p>
    }
    @if (draftBanner()) {
      <div class="de-draft">
        <span class="de-draft-text">
          ⚠ Unsaved draft found from a previous session.
          @if (draftChanges().length) {
            Changes to: <strong>{{ draftChanges().join(', ') }}</strong>.
          }
          Restore your in-progress edits?
        </span>
        <span class="de-draft-actions">
          <button type="button" class="de-draft-restore" (click)="restoreDraft()">Restore</button>
          <button type="button" class="de-draft-discard" (click)="discardDraft()">Discard</button>
        </span>
      </div>
    }

    @if (!occId() && resolved()) {
      <p class="de-warn">No occurrence found for "{{ slug() }}" on {{ date() }}. Create it first on the Events page.</p>
    } @else {
      <div class="de-grid">
        <nav class="de-nav">
          @for (s of sections(); track s.id) {
            <button type="button" [class.on]="active() === s.id" (click)="active.set(s.id)">
              {{ s.label }}
              @if (s.missingKey && missing(s.missingKey)) {
                <span class="de-warn-dot" title="No data yet">⚠</span>
              }
            </button>
          }
        </nav>

        <section class="de-body" [class.de-body-map]="active() === 'map'">
          @switch (active()) {
            @case ('eventConfig') {
              <h3>Event setup</h3>
              <div class="de-form">
                <label
                  ><span>Matchmaking start date</span
                  ><input type="date" [value]="ec('eventStart')" (input)="setStart($any($event.target).value)"
                /></label>
                <label
                  ><span>End date (incl. recovery · derived)</span><input type="date" [value]="ec('eventEnd')" disabled
                /></label>
                @if (!noCorners()) {
                  <label
                    ><span>Fight time (default 19:00 UTC)</span
                    ><input
                      [value]="ec('zeusTime')"
                      (input)="setEc('zeusTime', $any($event.target).value)"
                      placeholder="19:00 UTC"
                  /></label>
                }
                @if (isBehemoth()) {
                  <label>
                    <span>Trial of Scion starts on</span>
                    <select
                      [value]="ec('scionStart') || 'us'"
                      (change)="setEc('scionStart', $any($event.target).value)"
                    >
                      <option value="us">Our server (default)</option>
                      <option value="them">Enemy server</option>
                    </select>
                  </label>
                }
              </div>
              @if (isBehemoth()) {
                <p class="de-hint">
                  Scion windows alternate servers each slot; this sets which server the <strong>first</strong> window is
                  on (the game tends to start on the lowest server #, usually us).
                </p>
              }
              <h4>{{ noCorners() ? 'Our Kingdom' : 'Kingdoms (' + kCount() + ' servers)' }}</h4>
              @if (!isDuel() && !noCorners()) {
                <p class="de-hint">
                  Enter each server's number (e.g. <code>8</code>), its map corner, and that server's alliance tags
                  (comma-separated). Colour is fixed by corner.
                </p>
              } @else if (noCorners()) {
                <p class="de-hint">
                  1v1v1 — matchups are random each session, so we only record <strong>our own</strong> server number and
                  alliance tags here. (The opposing kingdoms per session go in the Sessions tab.)
                </p>
              }
              <app-editable-grid
                [columns]="SETUP_COLS()"
                [rows]="setupRows()"
                [fixedRows]="setupRowCount()"
                [hideMove]="true"
                (rowsChange)="setSetupRows($event)"
              />
            }
            @case ('map') {
              <app-map-editor [slug]="slug()" [eventId]="occId()" [doc]="doc()" />
            }
            @case ('invasionPlan') {
              <h3>Invasion plan — Imperial City</h3>
              <p class="de-hint">
                Draw the battle plan. Our half is <strong>blue</strong>, the enemy's <strong>red</strong> — this flips
                with the attack/defence side. Pick a tool, pick an alliance, then act on the map: place a
                <strong>Rally</strong> 🚩, <strong>Tower</strong> 🗼, or <strong>Siege</strong> 💥 manager (click), draw
                their march line with <strong>Arrow</strong> (drag from a leader to a node or open point — a march on
                the Imperial City auto-routes through the nearest gate), drop a <strong>Hazard</strong> ⚠️, or paint a
                <strong>Teleport</strong> quarter of our tile. <strong>Erase</strong> removes a leader (and its line) or
                a hazard.
              </p>

              @if (icAlliances().length === 0) {
                <p class="de-warn">
                  Add our alliances on <strong>Event setup</strong> first — the plan's markers key off them.
                </p>
              }

              <!-- side override -->
              <div class="de-ic-side">
                <span class="de-ic-k">Side</span>
                <button type="button" [class.on]="icSide() === 'attack'" (click)="icSetSide('attack')">
                  ⚔️ Attack (blue left)
                </button>
                <button type="button" [class.on]="icSide() === 'defend'" (click)="icSetSide('defend')">
                  🛡️ Defend (blue right)
                </button>
                <button
                  type="button"
                  class="de-ic-auto"
                  (click)="icSetSide(null)"
                  title="Follow the prep leader automatically"
                >
                  Auto (prep)
                </button>
              </div>

              <!-- tool palette -->
              <div class="de-ic-tools">
                <button type="button" [class.on]="icTool() === 'none'" (click)="icPickTool('none')">🖐 View</button>
                <button type="button" [class.on]="icTool() === 'rally'" (click)="icPickTool('rally')">
                  🚩 Rally Manager
                </button>
                <button type="button" [class.on]="icTool() === 'tower'" (click)="icPickTool('tower')">
                  🗼 Tower Manager
                </button>
                <!-- Siege is a DEFENSE-only tool — hidden when we're attacking. -->
                @if (icSide() === 'defend') {
                  <button type="button" [class.on]="icTool() === 'siege'" (click)="icPickTool('siege')">
                    💥 Siege Manager
                  </button>
                }
                <button type="button" [class.on]="icTool() === 'arrow'" (click)="icPickTool('arrow')">➴ Arrow</button>
                <button type="button" [class.on]="icTool() === 'hazard'" (click)="icPickTool('hazard')">
                  ⚠️ Hazard
                </button>
                <button type="button" [class.on]="icTool() === 'teleport'" (click)="icPickTool('teleport')">
                  📍 Teleport
                </button>
                <button type="button" [class.on]="icTool() === 'erase'" (click)="icPickTool('erase')">⌫ Erase</button>
                <button type="button" class="de-ic-clear" (click)="icClearPlan()">Clear all</button>
              </div>

              <!-- armed alliance (for place/arrow/teleport) -->
              @if (
                icTool() === 'rally' ||
                icTool() === 'siege' ||
                icTool() === 'tower' ||
                icTool() === 'arrow' ||
                icTool() === 'teleport'
              ) {
                <div class="de-ic-arm">
                  <span class="de-ic-k">Alliance</span>
                  @for (a of icAlliances(); track a.tag) {
                    <button
                      type="button"
                      class="de-ic-chip"
                      [class.on]="icArmed() === a.tag"
                      [style.--chip]="a.color"
                      (click)="icArm(a.tag)"
                    >
                      <span class="de-ic-sw" [style.background]="a.color"></span>{{ a.tag }}
                    </button>
                  }
                </div>
              }

              <app-ic-invasion-map
                [editable]="true"
                [plan]="invasionPlan()"
                [side]="icSide()"
                [alliances]="icAlliances()"
                [tool]="icTool()"
                [armedTag]="icArmed()"
                (planChange)="onInvasionPlanChange($event)"
              />

              <!-- Tower assignments (feeds the PvE Guide's Tower Assignments). -->
              @if (icAlliances().length) {
                <h4>Tower assignments</h4>
                <p class="de-hint">
                  Toggle each alliance's Sacred Tower(s) — an alliance can hold more than one. Shown on the PvE Guide
                  tab.
                </p>
                <div class="de-ic-towers">
                  @for (a of icAlliances(); track a.tag) {
                    <div class="de-ic-tower">
                      <span class="de-ic-sw" [style.background]="a.color"></span>
                      <span class="de-ic-tt" [style.color]="a.color">{{ a.tag }}</span>
                      <div class="de-ic-twbtns">
                        @for (tw of IC_TOWERS; track tw.id) {
                          <button
                            type="button"
                            class="de-ic-twbtn"
                            [class.on]="hasTower(a.tag, tw.id)"
                            [style.--chip]="a.color"
                            (click)="toggleTower(a.tag, tw.id)"
                          >
                            {{ tw.label }}
                          </button>
                        }
                      </div>
                    </div>
                  }
                </div>
              }
            }
            @case ('blessings') {
              <h3>Bloodline Blessings</h3>
              <p class="de-hint">
                Click a node to toggle it for each server. The tree follows the in-game unlock order (top → bottom);
                selecting a node auto-fills its prerequisites, and clearing one drops everything that depended on it.
                The growth <strong>stage</strong> is derived from Bloodline Purity, and Siege &amp; Health from the
                blessings (Iron Hoof / Mobile Fortress); Undying is always 3×.
              </p>
              <div class="de-bless">
                @for (side of ['us', 'them']; track side) {
                  <div class="de-bless-col">
                    <h4 [style.color]="side === 'us' ? '#5b8def' : '#f87171'">
                      {{ side === 'us' ? 'Us (Era #008)' : 'Opponent' }}
                    </h4>
                    <div class="de-bracket">
                      @for (step of BLESS_TREE; track $index; let i = $index) {
                        @if (i > 0) {
                          <!-- connector: every prior node routes down to centre
                               (merge = AND gate) then back out to this step's nodes. -->
                          <svg class="de-brk-join" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
                            <!-- orthogonal routing: each node drops vertically to
                                 the mid-line then runs horizontally into the centre
                                 merge (AND gate), and back out — right-angle forks. -->
                            @for (x of lanesFor(BLESS_TREE[i - 1].length); track x) {
                              <path [attr.d]="'M' + x + ' 0 V12 H50'" />
                            }
                            @for (x of lanesFor(step.length); track x) {
                              <path [attr.d]="'M50 12 H' + x + ' V24'" />
                            }
                          </svg>
                        }
                        <div class="de-brk-row" [class.two]="step.length === 2">
                          @for (n of step; track n.id) {
                            <button
                              type="button"
                              class="de-bless-btn"
                              [class.on]="hasBlessing($any(side), n.id)"
                              [class.us]="side === 'us'"
                              [class.them]="side === 'them'"
                              (click)="toggleBlessing($any(side), n.id)"
                            >
                              {{ n.name }} {{ n.tier }} <span class="de-brk-val">{{ n.value }}</span>
                            </button>
                          }
                        </div>
                      }
                    </div>
                  </div>
                }
              </div>
            }
            @case ('atkDef') {
              <h3>Attack-Defense invasion windows</h3>
              <p class="de-hint">
                Set each invasion window's in-game <strong>coordinate</strong>, <strong>date</strong>, and
                <strong>time</strong>. <span class="de-us">Attack</span> = our Behemoth invades the enemy server;
                <span class="de-opp">Defense</span> = their Behemoth invades us. Coord/date/time are kept in history
                (useful for replay); the <strong>spawn screenshot</strong> is live-only and is dropped once the event
                completes.
              </p>
              <div class="de-atkdef">
                @for (ph of ['attack', 'defense']; track ph) {
                  <div class="de-atkdef-col">
                    <h4 [style.color]="ph === 'attack' ? '#5b8def' : '#f87171'">
                      {{ ph === 'attack' ? 'Attack — we invade #077' : 'Defense — #077 invades #008' }}
                    </h4>
                    <label
                      ><span>Coordinate</span>
                      <input
                        type="text"
                        placeholder="e.g. 512, 640"
                        [value]="atkDef($any(ph), 'coord')"
                        (input)="setAtkDef($any(ph), 'coord', $any($event.target).value)"
                      />
                    </label>
                    <label
                      ><span>Date</span>
                      <input
                        type="date"
                        [value]="atkDef($any(ph), 'date')"
                        (input)="setAtkDef($any(ph), 'date', $any($event.target).value)"
                      />
                    </label>
                    <label
                      ><span>Time window</span>
                      <input
                        type="text"
                        placeholder="e.g. 19:00–20:30 UTC"
                        [value]="atkDef($any(ph), 'time')"
                        (input)="setAtkDef($any(ph), 'time', $any($event.target).value)"
                      />
                    </label>
                    <div class="de-shot">
                      <span class="de-shot-lbl"
                        >Spawn screenshot <em>(live only — removed when the event completes)</em></span
                      >
                      @if (atkDef($any(ph), 'screenshot'); as url) {
                        <img class="de-shot-thumb" [src]="url" alt="Spawn screenshot preview" />
                        <div class="de-shot-btns">
                          <label class="de-shot-btn"
                            >Replace<input type="file" accept="image/*" hidden (change)="uploadSpawn($any(ph), $event)"
                          /></label>
                          <button type="button" class="de-shot-btn del" (click)="removeSpawn($any(ph))">Remove</button>
                        </div>
                      } @else {
                        <label class="de-shot-btn">
                          @if (spawnBusy() === ph) {
                            Uploading…
                          } @else {
                            ⬆ Upload image
                          }
                          <input type="file" accept="image/*" hidden (change)="uploadSpawn($any(ph), $event)" />
                        </label>
                      }
                    </div>
                  </div>
                }
              </div>
            }
            @case ('chaosRift') {
              <h3>Rift Battlefield Sessions — 3 days × 3</h3>
              <p class="de-hint">
                Our running totals + the nine battlefield sessions (02:00 / 12:00 / 20:00 UTC each contest day). Day and
                time are fixed; fill in the matched <strong>servers</strong>, our <strong>result</strong>, and the
                <strong>Kingdom</strong> + <strong>Alliance</strong> points we scored. Accepts plain numbers.
              </p>
              <div class="de-crtotals">
                <label
                  ><span>Our Kingdom Points (total)</span>
                  <input
                    type="text"
                    inputmode="numeric"
                    placeholder="e.g. 1250000"
                    [value]="crTotal('kingdomPointsTotal')"
                    (input)="setCrTotal('kingdomPointsTotal', $any($event.target).value)"
                  />
                </label>
                <label
                  ><span>Our Alliance Points (total)</span>
                  <input
                    type="text"
                    inputmode="numeric"
                    placeholder="e.g. 480000"
                    [value]="crTotal('alliancePointsTotal')"
                    (input)="setCrTotal('alliancePointsTotal', $any($event.target).value)"
                  />
                </label>
              </div>
              <app-editable-grid
                [columns]="CR_SESSION_COLS()"
                [rows]="crSessionRows()"
                [fixedRows]="9"
                [hideMove]="true"
                (rowsChange)="setCrSessionRows($event)"
              />
            }
            @case ('kingdomPoints') {
              @if (isBehemoth()) {
                <h3>Behemoth Points &amp; Bloodline Purity</h3>
                <p class="de-hint">
                  Enter each side's running <strong>Behemoth Points</strong> (the score race — accepts 35B, 300.1M,
                  300,100,000…) and <strong>Bloodline Purity</strong> (runestones donated). These drive the score bar
                  and the Beast Taming purity race. Blank/0 still shows the bar at 0.
                </p>
                <div class="de-bscore">
                  <div class="de-bscore-col us">
                    <h4>Our Behemoth · {{ ourScoreLabel() }}</h4>
                    <label
                      ><span>Behemoth Points</span>
                      <input
                        type="text"
                        placeholder="e.g. 35B"
                        [value]="bScore('us')"
                        (input)="setBScore('us', $any($event.target).value)"
                      />
                    </label>
                    <label
                      ><span>Bloodline Purity</span>
                      <input
                        type="text"
                        placeholder="e.g. 382,673"
                        [value]="bPurity('us')"
                        (input)="setBPurity('us', $any($event.target).value)"
                      />
                    </label>
                  </div>
                  <div class="de-bscore-col them">
                    <h4>Enemy Behemoth · {{ oppScoreLabel() }}</h4>
                    <label
                      ><span>Behemoth Points</span>
                      <input
                        type="text"
                        placeholder="e.g. 63.9B"
                        [value]="bScore('them')"
                        (input)="setBScore('them', $any($event.target).value)"
                      />
                    </label>
                    <label
                      ><span>Bloodline Purity</span>
                      <input
                        type="text"
                        placeholder="e.g. 409,813"
                        [value]="bPurity('them')"
                        (input)="setBPurity('them', $any($event.target).value)"
                      />
                    </label>
                  </div>
                </div>
              } @else if (isPrep()) {
                <h3>Stage points</h3>
                <p class="de-hint">
                  Per-stage prep totals (billions). Values are locked — use the reconciler below, which keeps them
                  summing to the grand total. Toggle manual edit to override a cell.
                </p>

                <!-- reconcile calculator -->
                <div class="de-calc">
                  <div class="de-calc-row">
                    <label
                      ><span>Current stage</span>
                      <select [value]="calcStage()" (change)="calcStage.set(+$any($event.target).value)">
                        @for (st of prepStageList(); track $index; let i = $index) {
                          <option [value]="i">{{ i + 1 }} · {{ st.label }}</option>
                        }
                      </select>
                    </label>
                    @if (!calcIsInvasion()) {
                      <label
                        ><span class="de-us">This stage — Us (B)</span
                        ><input
                          type="text"
                          inputmode="decimal"
                          placeholder="e.g. 3.98 or 3.98B"
                          [value]="calcOursStage()"
                          (input)="calcOursStage.set($any($event.target).value)"
                      /></label>
                    }
                    <label
                      ><span class="de-us">{{
                        calcIsInvasion() ? 'Final total — Us (B)' : 'Grand total — Us (B)'
                      }}</span
                      ><input
                        type="text"
                        inputmode="decimal"
                        placeholder="e.g. 63.9 or 63.9B"
                        [value]="calcOursTotal()"
                        (input)="calcOursTotal.set($any($event.target).value)"
                    /></label>
                    @if (!calcIsInvasion()) {
                      <label
                        ><span class="de-opp">This stage — Opp (B)</span
                        ><input
                          type="text"
                          inputmode="decimal"
                          placeholder="e.g. 3.98 or 3.98B"
                          [value]="calcOppStage()"
                          (input)="calcOppStage.set($any($event.target).value)"
                      /></label>
                    }
                    <label
                      ><span class="de-opp">{{
                        calcIsInvasion() ? 'Final total — Opp (B)' : 'Grand total — Opp (B)'
                      }}</span
                      ><input
                        type="text"
                        inputmode="decimal"
                        placeholder="e.g. 63.9 or 63.9B"
                        [value]="calcOppTotal()"
                        (input)="calcOppTotal.set($any($event.target).value)"
                    /></label>
                    <button type="button" class="de-calc-btn" (click)="reconcileStages()">↻ Reconcile</button>
                  </div>
                  @if (calcIsInvasion()) {
                    <p class="de-hint">
                      Invasion isn’t entered directly — enter each side’s <strong>final total</strong> and the invasion
                      points are inferred (final − prep sum).
                    </p>
                  }
                  @if (calcMsg()) {
                    <p class="de-calc-msg" [class.warn]="calcWarn()">{{ calcMsg() }}</p>
                  }
                  <label class="de-calc-manual"
                    ><input
                      type="checkbox"
                      [checked]="stageManual()"
                      (change)="stageManual.set($any($event.target).checked)"
                    />
                    Allow manual stage edits</label
                  >
                </div>

                <app-editable-grid
                  [columns]="stageCols()"
                  [rows]="stageRows()"
                  [fixedRows]="prepStageList().length"
                  [hideMove]="true"
                  (rowsChange)="setStages($event)"
                />
              } @else {
                <h3>Kingdom points &amp; scoreboard</h3>
                <p class="de-hint">
                  Last updated {{ kpUpdated() || '—' }} (set automatically on Save). Rank is derived from points.
                </p>
                <app-editable-grid
                  [columns]="SCOREBOARD_COLS()"
                  [rows]="scoreboardRows()"
                  [fixedRows]="kCount()"
                  [hideMove]="true"
                  (rowsChange)="setScoreboard($event)"
                />
              }
            }
            @case ('alliancePoints') {
              <h3>Alliance points</h3>
              @if (isPrep()) {
                <p class="de-hint">
                  Our alliances (blue) and the opponent's (red). Tags auto-populate from Event Setup; enter points only.
                </p>
              }
              <app-editable-grid
                [columns]="ALLIANCE_PTS_COLS"
                [rows]="alliancePtsRows()"
                [fixedRows]="alliancePtsRowCount()"
                [hideMove]="true"
                (rowsChange)="setAlliancePts($event)"
              />
            }
            @case ('diplomacy') {
              <h3>Diplomacy / Rules of Engagement</h3>
              <p class="de-hint">
                One row per opponent server (from Event Setup). Set the <strong>relation</strong> and tick each
                <strong>front</strong> we fight on — the dashboard ROE table derives each server's stance (Ally /
                Neutral / Cautious / Aggressive / Hostile) from the fronts. Ally fights no fronts; Hostile fights all.
              </p>
              <app-editable-grid
                [columns]="diplomacyCols()"
                [rows]="diplomacyRows()"
                [fixedRows]="oppCount()"
                [hideMove]="true"
                (rowsChange)="setDiplomacy($event)"
              />
            }
            @case ('scouting') {
              <h3>Scouting</h3>
              <p class="de-hint">
                Enter each server's Stellar Dynasty rank, top-4 alliances and top-15 players. For bulk entry, import a
                scouting CSV below — it fills every server's alliance &amp; player tables at once (blank cells keep
                what's already there).
              </p>
              <div class="de-scout-import">
                <label class="de-ghost de-upload" title="Import a scouting CSV (alliances + players, all servers)">
                  ⬆ Import scouting CSV
                  <input type="file" accept=".csv,text/csv" (change)="importScoutingCsv($event)" hidden />
                </label>
                <app-import-info title="Scouting" templateName="scouting-template" [columns]="scoutImportColumns" />
                @if (scoutImportMsg()) {
                  <span class="de-scout-import-msg">{{ scoutImportMsg() }}</span>
                }
              </div>
              @if (scoutWarnings().length) {
                <div class="de-scout-warn">
                  <strong>⚠ {{ scoutWarnings().length }} note{{ scoutWarnings().length === 1 ? '' : 's' }}:</strong>
                  <button type="button" class="de-scout-warn-x" (click)="scoutWarnings.set([])" title="Dismiss">
                    ×
                  </button>
                  <ul>
                    @for (w of scoutWarnings(); track w) {
                      <li>{{ w }}</li>
                    }
                  </ul>
                </div>
              }
              @for (srv of scoutServers(); track srv.key) {
                <div class="de-scout">
                  <h4><span class="de-swatch" [style.background]="srv.color"></span> {{ srv.name }}</h4>
                  <label class="de-sd">
                    <span>Stellar Dynasty rank</span>
                    <input
                      type="number"
                      min="1"
                      inputmode="numeric"
                      placeholder="e.g. 41"
                      [value]="srv.sdRank"
                      (input)="setSdRank(srv.key, $any($event.target).value)"
                    />
                  </label>
                  <h5>Alliances (top 4)</h5>
                  <app-editable-grid
                    [columns]="SCOUT_ALLIANCE_COLS()"
                    [rows]="srv.alliances"
                    [fixedRows]="4"
                    [hideMove]="true"
                    (rowsChange)="setScoutGrid(srv.key, 'alliances', $event)"
                  />
                  <h5>Players (top 15)</h5>
                  <app-editable-grid
                    [columns]="scoutPlayerCols(srv.tags)"
                    [rows]="srv.players"
                    [fixedRows]="15"
                    [hideMove]="true"
                    (rowsChange)="setScoutGrid(srv.key, 'players', $event)"
                  />
                </div>
              }
            }
            @case ('serverTiers') {
              <h3>Server tiers</h3>
              <p class="de-hint">
                Labels are fixed. Server rows derive from Event Setup; enter a count per bracket. Import supported.
              </p>
              <app-editable-grid
                [columns]="tierCols()"
                [rows]="tierRows()"
                [fixedRows]="kCount()"
                [hideMove]="true"
                (rowsChange)="setTiers($event)"
              />
            }
            @case ('serverDepth') {
              <h3>Server depth</h3>
              <h4>Power</h4>
              <app-editable-grid
                [columns]="depthCols()"
                [rows]="depthRows('power')"
                [fixedRows]="kCount()"
                [hideMove]="true"
                (rowsChange)="setDepth('power', $event)"
              />
              <h4>Merit</h4>
              <app-editable-grid
                [columns]="depthCols()"
                [rows]="depthRows('merits')"
                [fixedRows]="kCount()"
                [hideMove]="true"
                (rowsChange)="setDepth('merits', $event)"
              />
            }
            @case ('placerGold') {
              <h3>Placer economy</h3>
              <p class="de-hint">
                Gates (by transition), Pillars and Gen /h are <strong>derived from the live map</strong> (read-only) —
                occupy nodes on the Map tab to change them. Pillars grant buffs/achievements but no placer gold. Only
                Flags and the peak columns are entered here.
              </p>
              <app-editable-grid
                [columns]="PLACER_COLS"
                [rows]="placerRows()"
                [fixedRows]="4"
                [hideMove]="true"
                (rowsChange)="setPlacer($event)"
              />
            }
            @case ('achievements') {
              <h3>Achievements (manual)</h3>
              <p class="de-hint">
                Only the achievements the dashboard can't derive from the map or points (occupation-point / timed
                feats). Columns are our live alliance tags from Event Setup. Enter a number per alliance
                @if (hasBoolAchievement()) {
                  , or <strong>yes</strong>/<strong>no</strong> for pass/fail rows
                }
                . Everything else on the dashboard's achievements table is computed automatically.
              </p>
              <app-editable-grid
                [columns]="achievementCols()"
                [rows]="achievementRows()"
                [fixedRows]="manualAchievements().length"
                [hideMove]="true"
                (rowsChange)="setAchievements($event)"
              />
            }
          }
        </section>
      </div>
    }
  `,
  styleUrl: './event-data-editor.page.scss',
})
export class EventDataEditorPage {
  private readonly route = inject(ActivatedRoute);
  private readonly events = inject(EventService);
  private readonly images = inject(EventImageService);
  private readonly mapStore = inject(MapStateStore);
  private readonly registry = inject(EventRegistryService);
  private readonly clock = inject(ClockService);
  private readonly rosters = inject(ServerRosterService);

  /** Our server's canonical roster (tag+name) from the shared server_rosters
   * table — used to prefill Event Setup + scouting for a fresh occurrence. */
  private readonly ourRoster = signal<RosterAllianceEntry[]>([]);

  readonly slug = toSignal(this.route.paramMap.pipe(map(p => p.get('slug') ?? '')), { initialValue: '' });
  readonly date = toSignal(this.route.paramMap.pipe(map(p => p.get('date') ?? '')), { initialValue: '' });
  readonly fmtServer = fmtServer;
  readonly ourNum = ourServerNumber();

  readonly doc = signal<Doc>({});
  readonly occId = signal<string | null>(null);
  readonly resolved = signal(false);
  readonly active = signal<SectionDef['id']>('eventConfig');
  readonly saving = signal(false);
  readonly saveMsg = signal<string | null>(null);
  readonly saveErr = signal(false);

  /** A pending localStorage draft (genuinely different from the DB doc) awaiting
   * Restore/Discard. */
  private readonly pendingDraft = signal<Doc | null>(null);
  /** The DB doc as loaded — the "truth" the draft is diffed against. A draft is
   * only kept/flagged when it actually differs from this (see the persist effect
   * + boot), so merely clicking through tabs no longer trips the banner. */
  private readonly baseline = signal<Doc>({});
  readonly draftBanner = computed(() => this.pendingDraft() !== null);
  /** Which sections the pending draft would change vs. the saved DB doc — shown
   * in the banner so Restore is never a blind leap. */
  readonly draftChanges = computed<string[]>(() => {
    const draft = this.pendingDraft();
    if (!draft) return [];
    const keys = changedDocKeys(this.baseline(), draft);
    const labels: string[] = [];
    let unlabeled = false;
    for (const k of keys) {
      const label = DOC_KEY_LABELS[k];
      if (label) labels.push(label);
      else unlabeled = true;
    }
    const uniq = [...new Set(labels)];
    if (unlabeled && !uniq.length) uniq.push('other data');
    return uniq;
  });
  /** Guards the persist effect from writing while we're still booting / restoring. */
  private draftReady = false;

  /** The occurrence's live-map holdings (keyed by alliance tag) — the source of
   * truth for derived placer gates/pillars/gen. Loaded from event_map_state and
   * recomputed whenever Event Setup (kingdoms/alliances) changes. */
  readonly mapHoldings = signal<Map<string, AllianceHoldings>>(new Map());

  readonly kCount = computed(() => kingdomCount(this.slug()));

  /** The event's static config (for map/prep detection). */
  private readonly cfg = computed(() => this.registry.getConfig(this.slug()));
  /** Only show the Map section when the event actually has map geometry. */
  readonly hasMap = computed(() => !!this.cfg()?.mapGeometry);
  /** Prep-war events (TME-style): stage points instead of a kingdom scoreboard,
   * no diplomacy, both-sides alliance points. Detected via the prep-tug bar. */
  readonly isPrep = computed(() => this.cfg()?.persistentBar === 'prepTug');
  /** Behemoth (1v1 score race): a single Behemoth-Points bar + Bloodline Purity.
   * Detected via its persistent bar, so the Scores & Purity editor shows. */
  readonly isBehemoth = computed(() => this.cfg()?.persistentBar === 'behemothScore');
  /** 1v1 events colour us blue / opponent red (vs. corner colours). */
  readonly isDuel = computed(() => this.kCount() === 2);
  /** Chaos Rift (1v1v1) has a triangular map with no fixed corner layout — so the
   * corner column + diplomacy/RoE don't apply (3-sided war, not bilateral). */
  readonly noCorners = computed(() => this.slug() === 'chaos-rift');
  /** How many server rows the setup grid shows. CR records only OUR server
   * (opponents are random per session); other events list every kingdom. */
  readonly setupRowCount = computed(() => (this.noCorners() ? 1 : this.kCount()));

  /** Row swatch colour for a setup server: us=blue / opp=red in a 1v1, a neutral
   * grey when the event has no corner layout (CR), else the map-corner colour. */
  private serverColor(s: SetupServer): string {
    if (this.isDuel()) return s.num === this.ourNum ? US_BLUE : OPP_RED;
    if (this.noCorners()) return '#8a90a5';
    return cornerColor(s.corner).color;
  }

  // ── Invasion plan (TME Imperial City map) ──────────────────────────────────
  /** Active editor tool for the IC map (place rally/tower/siege managers, draw arrows,
   * mark hazards, paint teleport quarters, erase). */
  readonly icTool = signal<IcTool>('none');
  /** Siege is a DEFENSE-only tool — if the side is (or becomes) attack while the
   * siege tool is active, snap back to View so it can't be used. */
  private readonly icSiegeGuard = effect(() => {
    if (this.icSide() === 'attack' && this.icTool() === 'siege') this.icTool.set('none');
  });
  /** Armed alliance tag for place/teleport tools. */
  readonly icArmed = signal<string | null>(null);
  /** The current invasion plan from the doc (empty-but-present fallback). */
  readonly invasionPlan = computed<InvasionPlan>(() => {
    const raw = this.obj(this.doc()['invasionPlan']);
    return {
      side: raw['side'] === 'defend' ? 'defend' : raw['side'] === 'attack' ? 'attack' : undefined,
      leaders: Array.isArray(raw['leaders']) ? (raw['leaders'] as InvasionPlan['leaders']) : [],
      arrows: Array.isArray(raw['arrows']) ? (raw['arrows'] as InvasionPlan['arrows']) : [],
      hazards: Array.isArray(raw['hazards']) ? (raw['hazards'] as InvasionPlan['hazards']) : [],
      teleport: Array.isArray(raw['teleport']) ? (raw['teleport'] as InvasionPlan['teleport']) : [],
      towers: Array.isArray(raw['towers']) ? (raw['towers'] as InvasionPlan['towers']) : [],
    };
  });
  /** Our alliances (from Event Setup) paired with the marker palette, for the
   * editor legend + the map. */
  readonly icAlliances = computed<IcAlliance[]>(() => {
    const us = this.setup().find(s => s.num === this.ourNum);
    return (us?.alliances ?? []).map((tag, i) => ({ tag, color: invasionAllianceColor(i) }));
  });
  /** Prep-ONLY tug totals (excludes the Invasion stage) — the attack/defense
   * side is decided on prep, never on invasion, per v1.0. */
  private prepOnlyTotals(): { ours: number; opp: number } {
    let ours = 0;
    let opp = 0;
    for (const s of this.prepStageList()) {
      if (s.label === EventDataEditorPage.INVASION_LABEL) continue;
      ours += s.ours;
      opp += s.opp;
    }
    return { ours, opp };
  }
  /** Resolved side: explicit plan.side, else prep leader attacks (defaults to
   * attack pre-start). Drives which half is blue in the editor preview. */
  readonly icSide = computed<InvasionSide>(() => {
    const explicit = this.invasionPlan().side;
    if (explicit) return explicit;
    // read the stages (tracked) so this recomputes on edits
    const { ours, opp } = this.prepOnlyTotals();
    return ours > 0 || opp > 0 ? (ours < opp ? 'defend' : 'attack') : 'attack';
  });

  /** Pick a tool; some tools require an armed alliance (auto-arm the first).
   * Siege is defense-only — refuse it while attacking. */
  icPickTool(t: IcTool): void {
    if (t === 'siege' && this.icSide() === 'attack') return;
    this.icTool.set(t);
    if ((t === 'rally' || t === 'siege' || t === 'tower' || t === 'arrow' || t === 'teleport') && !this.icArmed()) {
      this.icArmed.set(this.icAlliances()[0]?.tag ?? null);
    }
  }
  icArm(tag: string): void {
    this.icArmed.set(tag);
  }
  /** Persist a plan edit from the map into the doc. */
  onInvasionPlanChange(plan: InvasionPlan): void {
    this.patch('invasionPlan', plan);
  }

  /** The four Sacred Towers for the assignment toggles (from geometry). */
  readonly IC_TOWERS = IMPERIAL_CITY_GEOMETRY.nodes
    .filter(n => n.kind === 'tower')
    .map(n => ({ id: n.id, label: `${n.label.replace(' Sacred Tower', '')} (${n.compass})` }));
  /** Does an alliance currently hold this tower? (An alliance may hold several.) */
  hasTower(tag: string, towerId: string): boolean {
    return this.invasionPlan().towers.some(t => t.tag === tag && t.tower === towerId);
  }
  /** Toggle one of an alliance's tower assignments on/off. */
  toggleTower(tag: string, towerId: string): void {
    const plan = { ...this.invasionPlan() };
    plan.towers = this.hasTower(tag, towerId)
      ? plan.towers.filter(t => !(t.tag === tag && t.tower === towerId))
      : [...plan.towers, { tag, tower: towerId }];
    this.patch('invasionPlan', plan);
  }

  // ── Bloodline Blessings (Behemoth) ──────────────────────────────────────────
  /** The blessing unlock tree as ordered steps (rows of 1-2 nodes), driving the
   * editor's vertical bracket. */
  readonly BLESS_TREE = blessStepTree();
  /** Lane x-coordinates (in the 0-100 connector viewBox) for a step of N nodes,
   * matching the 2-lane grid: one node centres (50); two sit at each lane's
   * centre (25 / 75). */
  lanesFor(count: number): number[] {
    return count === 2 ? [25, 75] : [50];
  }
  private blessingsDoc(): { us: string[]; them: string[] } {
    const b = this.obj(this.doc()['blessings']);
    return {
      us: Array.isArray(b['us']) ? (b['us'] as string[]) : [],
      them: Array.isArray(b['them']) ? (b['them'] as string[]) : [],
    };
  }
  hasBlessing(side: 'us' | 'them', node: string): boolean {
    return this.blessingsDoc()[side].includes(node);
  }
  /** Toggle a node for a side WITH prereq enforcement (blessSetNode): enabling a
   * node auto-fills its prerequisites; disabling one drops everything that
   * depended on it. Result is stored in canonical unlock order. */
  toggleBlessing(side: 'us' | 'them', node: string): void {
    const b = this.blessingsDoc();
    const next = blessSetNode(b[side], node, !b[side].includes(node));
    this.patch('blessings', { ...b, [side]: next });
  }

  // ── Behemoth Points + Bloodline Purity ──────────────────────────────────────
  /** Side labels for the score form (our server · opponent). */
  readonly ourScoreLabel = computed(() => fmtServer(this.ourNum, 'full'));
  readonly oppScoreLabel = computed(() =>
    this.opponents()[0]?.num ? fmtServer(this.opponents()[0].num, 'full') : 'Opponent',
  );
  /** Raw-text edit buffers so the inputs show EXACTLY what the admin types
   * (e.g. mid-decimal "3.9") instead of re-deriving/reformatting on every
   * keystroke — which would fight the cursor and block decimals. Keyed
   * 'us'/'them'. Cleared on doc (re)load so the stored value drives display. */
  private readonly scoreBuf = signal<Record<string, string>>({});
  private readonly purityBuf = signal<Record<string, string>>({});
  /** Per-metric raw-row buffer for the Server Depth grids (power/merits), so a
   * keystroke isn't reformatted/parsed mid-entry. Cleared on doc (re)load. */
  private readonly depthBuf = signal<Partial<Record<'power' | 'merits', GridRow[]>>>({});
  /** Raw-row buffers for the prep-stage + alliance-points grids, same purpose:
   * suffix/decimal input (e.g. "3.98B") must survive keystrokes without being
   * reparsed mid-entry. Cleared on doc (re)load. */
  private readonly stageBuf = signal<GridRow[] | null>(null);
  private readonly alliancePtsBuf = signal<GridRow[] | null>(null);
  /** Lossless compact form of an absolute number for first display: keeps full
   * precision (3.98e9 → "3.98B", 300.1e6 → "300.1M"), unlike formatCompact's
   * 1-decimal rounding. */
  private fmtLossless(n: number): string {
    if (!Number.isFinite(n)) return '';
    const abs = Math.abs(n);
    const trim = (x: number) => String(Number(x.toFixed(6))); // drop float noise + trailing zeros
    if (abs >= 1e9) return trim(n / 1e9) + 'B';
    if (abs >= 1e6) return trim(n / 1e6) + 'M';
    if (abs >= 1e3) return trim(n / 1e3) + 'K';
    return trim(n);
  }
  bScore(side: 'us' | 'them'): string {
    const buf = this.scoreBuf()[side];
    if (buf !== undefined) return buf; // mid-edit: show literal keystrokes
    const prep = this.obj(this.doc()['prep']);
    const b = side === 'us' ? prep['totalOurs'] : prep['totalOpp'];
    if (b == null || b === '') return '';
    const n = Number(b); // stored in billions
    return Number.isFinite(n) ? this.fmtLossless(n * 1e9) : String(b);
  }
  bPurity(side: 'us' | 'them'): string {
    const buf = this.purityBuf()[side];
    if (buf !== undefined) return buf;
    const p = this.obj(this.doc()['purity']);
    const v = side === 'us' ? p['ours'] : p['opp'];
    if (v == null || v === '') return '';
    const n = Number(v);
    return Number.isFinite(n) ? n.toLocaleString('en-US') : String(v);
  }
  /** Write a side's Behemoth-Points (any format → billions) into prep (the bar
   * + dashboard read prep) AND mirror to kingdomScoreboard (raw points). */
  setBScore(side: 'us' | 'them', value: string): void {
    this.scoreBuf.update(b => ({ ...b, [side]: value })); // remember literal text
    const raw = parseGameNumber(value); // absolute units (e.g. 35e9)
    const billions = Number.isFinite(raw) ? raw / 1e9 : 0;
    const prep = this.obj(this.doc()['prep']);
    const ours = side === 'us' ? billions : Number(prep['totalOurs'] ?? 0) || 0;
    const opp = side === 'them' ? billions : Number(prep['totalOpp'] ?? 0) || 0;
    const ourLabel = fmtServer(this.ourNum, 'full');
    const oppLabel = this.oppScoreLabel();
    this.patch('prep', {
      ...prep,
      stages: [{ label: 'Behemoth Points', ours, opp }],
      totalOurs: ours,
      totalOpp: opp,
      ourLabel,
      oppLabel,
    });
    // mirror to the kingdom scoreboard (raw points) so History + anything that
    // reads kingdomScoreboard stays in sync.
    this.patch('kingdomScoreboard', [
      { server: fmtServer(this.ourNum, 'spaced'), points: ours * 1e9 },
      { server: fmtServer(this.opponents()[0]?.num ?? 0, 'spaced'), points: opp * 1e9 },
    ]);
  }
  /** Write a side's Bloodline Purity (plain count, any format). */
  setBPurity(side: 'us' | 'them', value: string): void {
    this.purityBuf.update(b => ({ ...b, [side]: value }));
    const n = parseGameNumber(value);
    const count = Number.isFinite(n) ? n : 0;
    const p = this.obj(this.doc()['purity']);
    const ours = side === 'us' ? count : Number(p['ours'] ?? 0) || 0;
    const opp = side === 'them' ? count : Number(p['opp'] ?? 0) || 0;
    this.patch('purity', { ours, opp, ourLabel: fmtServer(this.ourNum, 'full'), oppLabel: this.oppScoreLabel() });
  }

  /** Behemoth Attack-Defense invasion windows. `attack` = we invade the enemy
   * server; `defense` = they invade ours. coord/date/time persist to history;
   * screenshot is live-only (dropped when the occurrence completes). */
  readonly ATKDEF_FIELDS = ['coord', 'date', 'time', 'screenshot'] as const;
  private atkDefDoc(): Doc {
    return this.obj(this.doc()['atkDef']);
  }
  private atkDefPhase(phase: 'attack' | 'defense'): Doc {
    return this.obj(this.atkDefDoc()[phase]);
  }
  atkDef(phase: 'attack' | 'defense', field: string): string {
    const v = this.atkDefPhase(phase)[field];
    return v == null ? '' : String(v);
  }
  setAtkDef(phase: 'attack' | 'defense', field: string, value: string): void {
    const next = { ...this.atkDefPhase(phase), [field]: value };
    this.patch('atkDef', { ...this.atkDefDoc(), [phase]: next });
  }
  /** Which phase's spawn image is mid-upload (null = idle). */
  readonly spawnBusy = signal<'attack' | 'defense' | null>(null);
  /** Upload a spawn screenshot file → Supabase Storage → store its public URL
   * on the phase. Keyed by occurrence id + phase, so re-upload replaces it. */
  async uploadSpawn(phase: 'attack' | 'defense', ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const id = this.occId();
    if (!id) {
      this.saveErr.set(true);
      this.saveMsg.set('Save the occurrence before uploading images.');
      input.value = '';
      return;
    }
    this.spawnBusy.set(phase);
    const url = await this.images.upload(id, phase, file);
    this.spawnBusy.set(null);
    input.value = '';
    if (url) {
      // cache-bust so a replaced image (same path) refreshes in the editor + dash
      this.setAtkDef(phase, 'screenshot', `${url}?t=${file.size}`);
    } else {
      this.saveErr.set(true);
      this.saveMsg.set('Image upload failed — check you ran 16-event-images.sql and are signed in.');
    }
  }
  /** Delete a phase's spawn image (storage object + the stored URL). */
  async removeSpawn(phase: 'attack' | 'defense'): Promise<void> {
    const id = this.occId();
    if (id) await this.images.removeSlot(id, phase);
    this.setAtkDef(phase, 'screenshot', '');
  }
  /** Flip/clear the explicit side override (null = auto from prep). Changing the
   * side mirrors the whole battlefield, so every existing placement would land
   * in the wrong tile — confirm, then wipe the plan (keeping the new side). */
  icSetSide(side: InvasionSide | null): void {
    const current = this.icSide();
    const next = side ?? this.icAutoSide();
    const hasWork =
      this.invasionPlan().leaders.length > 0 ||
      this.invasionPlan().arrows.length > 0 ||
      this.invasionPlan().hazards.length > 0 ||
      this.invasionPlan().teleport.length > 0;
    if (next !== current && hasWork) {
      const ok = window.confirm(
        'Switching side flips the battlefield (our blue half moves to the other side), so your current placements would all be on the wrong tile. Clear the plan and switch?',
      );
      if (!ok) return;
    }
    // Start fresh on the new side; keep the explicit override (or clear it for Auto).
    const fresh = emptyInvasionPlan();
    if (side) fresh.side = side;
    this.patch('invasionPlan', fresh);
  }
  /** The side prep would pick automatically (no explicit override) — prep only. */
  private icAutoSide(): InvasionSide {
    const { ours, opp } = this.prepOnlyTotals();
    return ours > 0 || opp > 0 ? (ours < opp ? 'defend' : 'attack') : 'attack';
  }
  /** Clear the whole plan (keeps the current side override). */
  icClearPlan(): void {
    if (!window.confirm('Clear the entire invasion plan (leaders, lines, hazards, teleports)?')) return;
    const side = this.invasionPlan().side;
    const fresh = emptyInvasionPlan();
    if (side) fresh.side = side;
    this.patch('invasionPlan', fresh);
  }

  // ── column defs ──────────────────────────────────────────────────────────
  // In a 1v1 the corner is meaningless (colour is fixed blue=us / red=them and
  // nothing reads the corner), so we drop that column. CR (1v1v1) has no fixed
  // corner layout either. 4-kingdom events keep it — corner assigns the map colour.
  readonly SETUP_COLS = computed<GridColumn[]>(() => {
    const cols: GridColumn[] = [{ key: 'num', label: 'Server #', width: '90px' }];
    if (!this.isDuel() && !this.noCorners())
      cols.push({ key: 'corner', label: 'Corner', type: 'select', options: CORNER_NAMES, width: '110px' });
    // CR has no fixed corner colour, so the swatch column is noise — drop it.
    if (!this.noCorners()) cols.push({ key: 'color', label: 'Colour', swatch: true, width: '70px' });
    cols.push({ key: 'alliances', label: 'Alliances (comma-separated tags)' });
    return cols;
  });
  // 1v1 (Behemoth): colour is fixed blue=us / red=them and rank is meaningless
  // (2 rows). 4-kingdom: keep the rank + corner-colour columns.
  readonly SCOREBOARD_COLS = computed<GridColumn[]>(() => {
    const cols: GridColumn[] = [];
    if (!this.isDuel()) cols.push({ key: 'rank', label: 'Rank', locked: true, width: '60px' });
    cols.push({ key: 'color', label: '', swatch: true, width: '46px' });
    cols.push({ key: 'server', label: 'Server', locked: true });
    cols.push({ key: 'points', label: 'Points' });
    return cols;
  });
  readonly ALLIANCE_PTS_COLS: GridColumn[] = [
    { key: 'color', label: '', swatch: true, width: '46px' },
    { key: 'tag', label: 'Tag', locked: true },
    { key: 'points', label: 'Points' },
  ];
  // No Rank column — the 4 rows ARE the ranking (row order = rank). Cross-Border
  // is a TME-only invasion metric; Behemoth (and others) don't have it.
  readonly SCOUT_ALLIANCE_COLS = computed<GridColumn[]>(() => {
    const cols: GridColumn[] = [
      { key: 'tag', label: 'Tag' },
      { key: 'name', label: 'Name' },
      { key: 'power', label: 'Power' },
      { key: 'merits', label: 'Merits' },
    ];
    if (this.slug() === 'tme') cols.push({ key: 'crossBorder', label: 'Cross-Border' });
    return cols;
  });
  // Gates (by transition), Pillars and Gen/h are DERIVED from the live map
  // (read-only). Pillars give NO placer gold. Only flags + peaks are entered.
  readonly PLACER_COLS: GridColumn[] = [
    { key: 'tag', label: 'Tag', locked: true },
    { key: 'gatesZ1Z2', label: 'Z1→Z2', locked: true, width: '70px' },
    { key: 'gatesZ2Z2', label: 'Z2↔Z2', locked: true, width: '70px' },
    { key: 'gatesZ2Z3', label: 'Z2→Z3', locked: true, width: '70px' },
    { key: 'pillars', label: 'Pillars', locked: true, width: '70px' },
    { key: 'genPerHour', label: 'Gen /h', locked: true, width: '90px' },
    { key: 'flags', label: 'Flags' },
    { key: 'flagsPeak', label: 'Flags peak' },
    { key: 'pillarsPeak', label: 'Pillars peak' },
  ];

  readonly sections = computed<SectionDef[]>(() => {
    const prep = this.isPrep();
    const base: SectionDef[] = [{ id: 'eventConfig', label: 'Event setup', missingKey: 'eventConfig' }];
    // Map only when the event actually has geometry.
    if (this.hasMap()) base.push({ id: 'map', label: 'Map' });
    // Prep events show stage points; land-war events show the kingdom scoreboard.
    base.push({
      id: 'kingdomPoints',
      label: this.isBehemoth() ? 'Behemoth points' : prep ? 'Stage points' : 'Kingdom points',
      missingKey: 'kingdomScoreboard',
    });
    base.push({ id: 'alliancePoints', label: 'Alliance points', missingKey: 'alliancePoints' });
    // Rules of Engagement is a bilateral land-war surface — no diplomacy on a
    // prep-tug event, nor on CR (a 3-sided 1v1v1 with no per-opponent RoE).
    if (!prep && !this.noCorners()) base.push({ id: 'diplomacy', label: 'Diplomacy / ROE', missingKey: 'diplomacy' });
    // Chaos Rift: its own 3×3 session tracker (servers/result/points per session)
    // in place of scouting/tiers/depth — this event is light on intel.
    if (this.slug() === 'chaos-rift') {
      base.push({ id: 'chaosRift', label: 'Sessions (3×3)' });
    } else {
      base.push({ id: 'scouting', label: 'Scouting', missingKey: 'scouting' });
      base.push({ id: 'serverTiers', label: 'Server tiers', missingKey: 'serverTiers' });
      base.push({ id: 'serverDepth', label: 'Server depth', missingKey: 'serverDepth' });
    }
    if (this.slug() === 'desolate') base.push({ id: 'placerGold', label: 'Placer economy', missingKey: 'placerGold' });
    // Manual achievements: only the rows the dashboard can't derive from map/points.
    if (this.manualAchievements().length) base.push({ id: 'achievements', label: 'Achievements (manual)' });
    // TME has no zone map but DOES have the Imperial City invasion-plan overlay.
    if (this.slug() === 'tme') base.push({ id: 'invasionPlan', label: 'Invasion plan' });
    // Behemoth: per-side Bloodline Blessings owned-node state + the
    // Attack-Defense invasion windows (coord/date/time + live spawn shots).
    if (this.slug() === 'behemoth') {
      base.push({ id: 'blessings', label: 'Blessings' });
      base.push({ id: 'atkDef', label: 'Attack-Defense' });
    }
    return base;
  });

  /** Keep the active section valid when the section list changes per event
   * type (e.g. Map hidden for TME) — snap back to Event setup if it vanished. */
  private readonly activeGuard = effect(() => {
    const ids = this.sections().map(s => s.id);
    if (ids.length && !ids.includes(this.active())) this.active.set('eventConfig');
  });

  /** Per-occurrence draft key. Stable across reloads of the same event+date. */
  private draftKey(): string {
    return `aoem.draft.${this.slug()}.${this.date()}`;
  }

  constructor() {
    void this.boot();
    // Persist the working doc to localStorage on change (reload-survival), but
    // ONLY when it genuinely differs from the saved DB doc. Clicking through
    // tabs can rebuild the doc object (new reference, same content) or re-stamp
    // derived values; persisting those produced a phantom "unsaved draft" banner
    // on reload with nothing actually changed. Diffing against the baseline kills
    // that false positive — and clears any stale key once edits are undone back
    // to the saved state. Gated by draftReady so boot()/restore don't self-trigger.
    effect(() => {
      const d = this.doc();
      if (!this.draftReady || !this.occId()) return;
      try {
        if (docsEqual(d, this.baseline())) {
          localStorage.removeItem(this.draftKey());
        } else {
          localStorage.setItem(this.draftKey(), JSON.stringify(d));
        }
      } catch {
        /* quota / unavailable — drafts are best-effort */
      }
    });
    // Refresh the live-map holdings whenever the Placer tab is open (DD only).
    // Reads the occurrence's saved live map + current Event Setup, so gate/pillar
    // counts reflect the map the moment the admin opens the tab.
    effect(() => {
      const id = this.occId();
      const isPlacer = this.active() === 'placerGold';
      // touch kingdoms so re-deriving picks up alliance/corner edits
      const kingdomsLen = (this.ecObj()['kingdoms'] as unknown[] | undefined)?.length ?? 0;
      void kingdomsLen;
      if (id && isPlacer) untracked(() => void this.refreshMapHoldings(id));
    });
  }

  /** Load the occurrence's saved LIVE map state and derive per-alliance holdings
   * (gates-by-transition, pillars, gen/h). Empty map → empty holdings. */
  private async refreshMapHoldings(eventId: string): Promise<void> {
    const cfg = this.registry.getConfig(this.slug());
    const geo = cfg?.mapGeometry;
    if (!geo) {
      this.mapHoldings.set(new Map());
      return;
    }
    const live = await this.mapStore.load(eventId, this.slug(), 'live');
    if (!live) {
      this.mapHoldings.set(new Map());
      return;
    }
    // Build the kingdoms + allianceServer maps deriveMapView needs from Setup.
    const setup = this.setup();
    const kingdoms: Kingdom[] = setup.map(s => {
      const cc = cornerColor(s.corner);
      return {
        server: fmtServer(s.num, 'spaced'),
        display: fmtServer(s.num, 'full'),
        corner: s.corner,
        color: cc.color,
        barColor: cc.barColor,
        rgb: cc.rgb,
        us: s.num === this.ourNum,
      };
    });
    const allianceServer: Record<string, string> = {};
    for (const s of setup) for (const tag of s.alliances) allianceServer[tag] = fmtServer(s.num, 'spaced');
    const startMs = Date.parse(this.ec('eventStart'));
    const view = deriveMapView(
      geo,
      live.state,
      live.routes,
      live.strongholds,
      kingdoms,
      allianceServer,
      startMs,
      this.clock.now(),
    );
    this.mapHoldings.set(new Map(view.holdings.map(h => [h.tag, h])));
  }

  private async boot(): Promise<void> {
    const occ = await this.events.resolveByDate(this.slug(), this.date());
    this.resolved.set(true);
    if (!occ) return;
    this.occId.set(occ.id);
    // Roster (shared across event types) + the occurrence doc are independent —
    // load them in parallel rather than serially. Roster prefills Event Setup +
    // scouting; the doc is this occurrence's stored data.
    const [roster, dbDoc] = await Promise.all([this.rosters.forServer(this.ourNum), this.events.loadDoc(occ.id)]);
    this.ourRoster.set(roster);
    if (dbDoc) {
      this.doc.set(dbDoc);
      // The DB doc is the truth the draft is diffed against.
      this.baseline.set(dbDoc);
    } else {
      // Fresh occurrence: start EMPTY except for this occurrence's own dates and
      // OUR server pre-seeded (number + its roster tags) from server_rosters —
      // so the admin only enters opponent data + points. Opponent kingdoms stay
      // blank for the admin to fill. Static JSON is NOT inherited.
      const ourTags = this.ourRoster().map(a => a.tag);
      const seed: Doc = {
        schemaVersion: 2,
        eventConfig: {
          eventStart: occ.startDate,
          eventEnd: deriveEndDate(this.slug(), occ.startDate),
          ourServer: fmtServer(this.ourNum, 'spaced'),
          ourAlliances: ourTags,
          kingdoms: ourTags.length
            ? [
                {
                  server: fmtServer(this.ourNum, 'spaced'),
                  display: fmtServer(this.ourNum, 'full'),
                  us: true,
                  alliances: ourTags,
                },
              ]
            : [],
        },
      };
      this.doc.set(seed);
      // Nothing saved yet → the seeded doc is the baseline, so opening a brand-new
      // occurrence doesn't instantly look like an unsaved draft.
      this.baseline.set(seed);
    }
    // A reload-surviving draft? Offer to restore it — but ONLY if it genuinely
    // differs from the saved doc (a no-op draft left by tab-clicking is dropped,
    // not shown). Draft becomes live only via Restore; we never auto-apply.
    const draft = this.readDraft();
    if (draft && !docsEqual(draft, this.baseline())) {
      this.pendingDraft.set(draft);
    } else {
      if (draft) this.discardDraft(); // stale no-op key — clean it up
      this.pendingDraft.set(null);
    }
    // From here on, doc changes are the user's — safe to persist.
    this.draftReady = true;
    // Loaded doc drives the score/purity inputs — drop any stale edit buffers.
    this.scoreBuf.set({});
    this.purityBuf.set({});
    this.depthBuf.set({});
    this.stageBuf.set(null);
    this.alliancePtsBuf.set(null);
  }

  private readDraft(): Doc | null {
    try {
      const raw = localStorage.getItem(this.draftKey());
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Doc;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  restoreDraft(): void {
    const d = this.pendingDraft();
    if (d) this.doc.set(d);
    this.pendingDraft.set(null);
    this.scoreBuf.set({});
    this.purityBuf.set({});
    this.depthBuf.set({});
    this.stageBuf.set(null);
    this.alliancePtsBuf.set(null);
    this.saveErr.set(false);
    this.saveMsg.set('↩ Draft restored — review, then Save to persist.');
  }

  discardDraft(): void {
    try {
      localStorage.removeItem(this.draftKey());
    } catch {
      /* ignore */
    }
    this.pendingDraft.set(null);
  }

  missing(section: DataSection): boolean {
    return isSectionMissing(this.doc(), section);
  }

  // ── doc helpers ────────────────────────────────────────────────────────────
  // ── Chaos Rift sessions (3 days × 3) ──────────────────────────────────────
  private static readonly CR_TIMES = ['02:00 UTC', '12:00 UTC', '20:00 UTC'];
  readonly CR_SESSION_COLS = computed<GridColumn[]>(() => [
    { key: 'day', label: 'Day', locked: true, width: '70px' },
    { key: 'time', label: 'Session', locked: true, width: '110px' },
    { key: 'servers', label: 'Servers (matchup)' },
    { key: 'result', label: 'Result', type: 'select', options: ['', 'win', 'loss', 'draw'], width: '100px' },
    { key: 'kingdomPoints', label: 'Kingdom pts', width: '120px' },
    { key: 'alliancePoints', label: 'Alliance pts', width: '120px' },
  ]);
  /** The 9 session rows (day/time fixed), hydrated from the doc. */
  readonly crSessionRows = computed<GridRow[]>(() => {
    const cr = this.obj(this.doc()['chaosRift']);
    const sessions = Array.isArray(cr['sessions']) ? (cr['sessions'] as Doc[]) : [];
    return Array.from({ length: 9 }, (_, i) => {
      const day = Math.floor(i / 3) + 1;
      const si = (i % 3) + 1;
      const s = sessions.find(x => Number(x['day']) === day && Number(x['sessionIndex']) === si) ?? {};
      return {
        day: `Day ${day}`,
        time: EventDataEditorPage.CR_TIMES[si - 1]!,
        servers: String(s['servers'] ?? ''),
        result: String(s['result'] ?? ''),
        kingdomPoints: s['kingdomPoints'] != null ? String(s['kingdomPoints']) : '',
        alliancePoints: s['alliancePoints'] != null ? String(s['alliancePoints']) : '',
      };
    });
  });
  setCrSessionRows(rows: GridRow[]): void {
    const sessions = rows.map((r, i) => ({
      day: Math.floor(i / 3) + 1,
      sessionIndex: (i % 3) + 1,
      servers: (r['servers'] ?? '').trim(),
      result: r['result'] ?? '',
      kingdomPoints: Number((r['kingdomPoints'] ?? '').replace(/[^0-9.]/g, '')) || 0,
      alliancePoints: Number((r['alliancePoints'] ?? '').replace(/[^0-9.]/g, '')) || 0,
    }));
    const cr = this.obj(this.doc()['chaosRift']);
    this.patch('chaosRift', { ...cr, sessions });
  }
  crTotal(key: 'kingdomPointsTotal' | 'alliancePointsTotal'): string {
    const v = this.obj(this.doc()['chaosRift'])[key];
    return v == null ? '' : String(v);
  }
  setCrTotal(key: 'kingdomPointsTotal' | 'alliancePointsTotal', value: string): void {
    const cr = this.obj(this.doc()['chaosRift']);
    this.patch('chaosRift', { ...cr, [key]: Number(value.replace(/[^0-9.]/g, '')) || 0 });
  }

  private obj(v: unknown): Doc {
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Doc) : {};
  }
  private patch(key: string, value: unknown): void {
    this.doc.set({ ...this.doc(), [key]: value });
  }
  private ecObj(): Doc {
    return this.obj(this.doc()['eventConfig']);
  }
  ec(key: string): string {
    const v = this.ecObj()[key];
    return v == null ? '' : String(v);
  }
  setEc(key: string, value: string): void {
    this.patch('eventConfig', { ...this.ecObj(), [key]: value });
  }

  // ── Event Setup: the single source the other tabs derive from ───────────────
  /** The setup servers, in a stable order (ours first). */
  private setup(): SetupServer[] {
    const kingdoms = (this.ecObj()['kingdoms'] as Doc[] | undefined) ?? [];
    return kingdoms.map(k => ({
      num: serverNumber(String(k['server'] ?? k['num'] ?? '')),
      corner: String(k['corner'] ?? ''),
      alliances: Array.isArray(k['alliances'])
        ? (k['alliances'] as string[])
        : String(k['alliances'] ?? '')
            .split(',')
            .map(s => s.trim())
            .filter(Boolean),
    }));
  }
  private ours(): SetupServer | undefined {
    return this.setup().find(s => s.num === this.ourNum);
  }
  private opponents(): SetupServer[] {
    return this.setup().filter(s => s.num !== this.ourNum);
  }

  setStart(value: string): void {
    const ec = { ...this.ecObj(), eventStart: value, eventEnd: deriveEndDate(this.slug(), value) };
    this.patch('eventConfig', ec);
  }

  setupRows(): GridRow[] {
    const rows = this.setup().map(s => ({
      num: s.num ? String(s.num) : '',
      corner: s.corner,
      color: this.serverColor(s),
      alliances: s.alliances.join(', '),
    }));
    // seed to the fixed count (first row defaults to ours). In a 1v1 the colour
    // is us-blue (row 0) / opp-red; else neutral until a corner is chosen. CR
    // records only OUR row (count 1).
    const count = this.setupRowCount();
    while (rows.length < count) {
      const isUs = rows.length === 0;
      rows.push({
        num: isUs ? String(this.ourNum) : '',
        corner: '',
        color: this.isDuel() ? (isUs ? US_BLUE : OPP_RED) : '#8a90a5',
        alliances: '',
      });
    }
    return rows.slice(0, count);
  }
  setSetupRows(rows: GridRow[]): void {
    const duel = this.isDuel();
    const noCorners = this.noCorners();
    const kingdoms = rows.map(r => {
      const num = serverNumber(r['num']);
      // 1v1 has no corner column; colour is fixed blue=us / red=them. CR (1v1v1)
      // has no corners → neutral grey. 4-kingdom takes its colour from the corner.
      const corner = r['corner'] ?? '';
      const us = num === this.ourNum;
      const cc = duel
        ? us
          ? { color: US_BLUE, rgb: US_BLUE_RGB, barColor: US_BLUE }
          : { color: OPP_RED, rgb: OPP_RED_RGB, barColor: OPP_RED }
        : noCorners
          ? { color: '#8a90a5', rgb: '138,144,165', barColor: '#8a90a5' }
          : cornerColor(corner);
      const alliances = (r['alliances'] ?? '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      return {
        server: fmtServer(num, 'spaced'), // normalized "Era 8" for data compatibility
        display: fmtServer(num, 'full'),
        corner,
        color: cc.color,
        rgb: cc.rgb,
        barColor: cc.barColor,
        us,
        alliances,
      };
    });
    // also keep servers[] + ourServer + ourAlliances in sync for the normalizer
    const ec: Doc = { ...this.ecObj(), kingdoms };
    ec['servers'] = kingdoms.map(k => k['server']);
    ec['ourServer'] = fmtServer(this.ourNum, 'spaced');
    ec['ourAlliances'] =
      this.setup().find(s => s.num === this.ourNum)?.alliances ?? kingdoms.find(k => k['us'])?.alliances ?? [];
    // recompute ourAlliances from the edited rows
    const oursRow = kingdoms.find(k => k['us']);
    if (oursRow) ec['ourAlliances'] = oursRow['alliances'];
    this.patch('eventConfig', ec);
  }

  // ── Stage points (prep events: TME) + reconcile calculator ──────────────────
  /** Default prep stage labels when the doc has no prep block yet (fresh TME). */
  // Five prep stages + the Invasion stage. Invasion isn't entered directly: you
  // enter the FINAL total and its points are inferred (final − Σ prep).
  private static readonly TME_PREP_STAGES = [
    'Forging Gear',
    'Enhancing Buildings',
    'Enhancing Technologies',
    'Unit Training',
    'Power Boost',
  ];
  static readonly INVASION_LABEL = 'Invasion';
  private static readonly TME_STAGES = [...EventDataEditorPage.TME_PREP_STAGES, EventDataEditorPage.INVASION_LABEL];

  /** The prep stages to render: the doc's own labels if present, else defaults. */
  prepStageList(): { label: string; ours: number; opp: number }[] {
    const prep = this.obj(this.doc()['prep']);
    const stages = (prep['stages'] as Doc[] | undefined) ?? [];
    const list = stages.length
      ? stages.map(s => ({ label: String(s['label'] ?? ''), ours: Number(s['ours']) || 0, opp: Number(s['opp']) || 0 }))
      : EventDataEditorPage.TME_STAGES.map(label => ({ label, ours: 0, opp: 0 }));
    // Ensure the Invasion stage exists (older docs stored only the 5 prep
    // stages). Append it so the 6th-stage reconcile + display have a slot.
    if (!list.some(s => s.label === EventDataEditorPage.INVASION_LABEL)) {
      list.push({ label: EventDataEditorPage.INVASION_LABEL, ours: 0, opp: 0 });
    }
    return list;
  }

  // reconcile calculator inputs
  readonly calcStage = signal(0);
  readonly calcOursStage = signal('');
  readonly calcOursTotal = signal('');
  readonly calcOppStage = signal('');
  readonly calcOppTotal = signal('');
  readonly calcMsg = signal<string | null>(null);
  readonly calcWarn = signal(false);
  /** When off (default) the stage cells are locked; the reconciler writes them. */
  readonly stageManual = signal(false);

  readonly oppLabel = computed(() =>
    this.opponents()[0]?.num ? fmtServer(this.opponents()[0].num, 'full') : 'Opponent',
  );

  stageCols(): GridColumn[] {
    const locked = !this.stageManual();
    return [
      { key: 'stage', label: 'Stage', locked: true },
      { key: 'usColor', label: '', swatch: true, width: '34px' },
      { key: 'ours', label: `Us (B)`, locked },
      { key: 'oppColor', label: '', swatch: true, width: '34px' },
      { key: 'opp', label: `${this.oppLabel()} (B)`, locked },
    ];
  }
  stageRows(): GridRow[] {
    // Mid-edit buffer so a suffixed/decimal keystroke isn't reparsed mid-entry.
    const buf = this.stageBuf();
    if (buf) return buf;
    const stages = this.prepStageList();
    const rows: GridRow[] = stages.map((s, i) => ({
      stage: `${i + 1} · ${s.label}`,
      usColor: US_BLUE,
      ours: s.ours ? String(s.ours) : '',
      oppColor: OPP_RED,
      opp: s.opp ? String(s.opp) : '',
    }));
    return rows;
  }
  setStages(rows: GridRow[]): void {
    this.stageBuf.set(rows); // keep literal keystrokes until (re)load
    const labels = this.prepStageList().map(s => s.label);
    // Accept full digits or K/M/B shorthand per cell; stored in billions.
    const toB = (v: unknown) => {
      const b = parseToBillions(v);
      return Number.isFinite(b) ? b : 0;
    };
    const stages = rows.map((r, i) => ({ label: labels[i] ?? '', ours: toB(r['ours']), opp: toB(r['opp']) }));
    this.writePrep(stages);
  }

  /** Persist the stage list + derived totals + kingdomScoreboard mirror. */
  private writePrep(stages: { label: string; ours: number; opp: number }[]): void {
    const totalOurs = round3(stages.reduce((a, s) => a + s.ours, 0));
    const totalOpp = round3(stages.reduce((a, s) => a + s.opp, 0));
    const prep = this.obj(this.doc()['prep']);
    const ourRankings = (prep['ourRankings'] as unknown) ?? [];
    const oppRankings = (prep['oppRankings'] as unknown) ?? [];
    this.patch('prep', {
      ...prep,
      stages,
      totalOurs,
      totalOpp,
      ourLabel: fmtServer(this.ourNum, 'full'),
      oppLabel: this.oppLabel(),
      ourRankings,
      oppRankings,
    });
    // Mirror the tug totals into the kingdom scoreboard the persistent bar reads
    // (us vs opponent, scaled to raw points — billions × 1e9).
    this.patch('kingdomScoreboard', [
      { server: fmtServer(this.ourNum, 'spaced'), points: totalOurs * 1e9 },
      { server: fmtServer(this.opponents()[0]?.num ?? 0, 'spaced'), points: totalOpp * 1e9 },
    ]);
  }

  /** The index of the Invasion stage (last), or -1 if the list has none. */
  invasionIdx(): number {
    return this.prepStageList().findIndex(s => s.label === EventDataEditorPage.INVASION_LABEL);
  }
  /** True when the reconciler's selected stage is the Invasion stage — which
   * behaves differently: you enter the FINAL total, and the invasion points are
   * INFERRED as final − Σ(prep stages). */
  readonly calcIsInvasion = computed(
    () =>
      this.calcStage() === this.prepStageList().length - 1 && this.invasionIdx() === this.prepStageList().length - 1,
  );

  /** Reconcile. Prep stages (1-5): set the current stage, true-up the PRIOR so
   * they sum to the grand total. Invasion stage: the grand total is the FINAL
   * score; invasion = final − Σ(prep), clamped to ≥0, prep left untouched. */
  reconcileStages(): void {
    const stages = this.prepStageList().map(s => ({ ...s }));
    const idx = Math.max(0, Math.min(this.calcStage(), stages.length - 1));
    // Accept full digits or K/M/B shorthand (standard across all points editors);
    // values are stored in BILLIONS. Blank → null (skip that side).
    const num = (v: string) => {
      if (v.trim() === '') return null;
      const b = parseToBillions(v);
      return Number.isFinite(b) ? b : null;
    };
    const invIdx = this.invasionIdx();
    const invasion = idx === invIdx && invIdx >= 0;
    let warned = false;

    if (invasion) {
      // Grand-total inputs are the FINAL score; infer invasion = final − Σprep.
      const applyInv = (key: 'ours' | 'opp', finalStr: string) => {
        const final = num(finalStr);
        if (final == null || !Number.isFinite(final)) return;
        const prepSum = stages.reduce((a, s, i) => (i === invIdx ? a : a + s[key]), 0);
        const inv = round3(final - prepSum);
        stages[invIdx][key] = Math.max(0, inv);
        if (inv < 0) warned = true;
      };
      applyInv('ours', this.calcOursTotal());
      applyInv('opp', this.calcOppTotal());
      this.writePrep(stages);
      this.calcWarn.set(warned);
      this.calcMsg.set(
        warned
          ? '⚠ Final total is below the prep sum — invasion would be negative (clamped to 0). Check your numbers.'
          : '✓ Invasion inferred from the final total (final − prep).',
      );
      return;
    }

    const apply = (key: 'ours' | 'opp', stageVal: number | null, totalStr: string) => {
      const total = num(totalStr);
      if (total == null || !Number.isFinite(total)) return; // no grand total → skip this side
      const r = reconcileStage(
        stages.map(s => s[key]),
        idx,
        stageVal,
        total,
      );
      r.values.forEach((v, i) => (stages[i][key] = v));
      if (r.clamped) warned = true;
    };
    apply('ours', num(this.calcOursStage()), this.calcOursTotal());
    apply('opp', num(this.calcOppStage()), this.calcOppTotal());
    this.writePrep(stages);
    this.calcWarn.set(warned);
    this.calcMsg.set(
      warned
        ? '⚠ Totals don’t reconcile — the prior stage would go negative (clamped to 0). Check your numbers.'
        : '✓ Stages reconciled to the grand total.',
    );
  }

  // ── Kingdom points / scoreboard ─────────────────────────────────────────────
  kpUpdated(): string {
    return String(this.obj(this.doc()['kingdomPoints'])['lastUpdated'] ?? '');
  }
  scoreboardRows(): GridRow[] {
    const existing = (this.doc()['kingdomScoreboard'] as Doc[] | undefined) ?? [];
    const pointsByServer = new Map(
      existing.map(r => [serverNumber(String(r['server'] ?? '')), String(r['points'] ?? '')]),
    );
    const rows = this.setup().map(s => ({
      server: fmtServer(s.num, 'full'),
      // 1v1 → us-blue / opp-red (serverColor); 4-kingdom → corner colour.
      color: this.serverColor(s),
      points: pointsByServer.get(s.num) ?? '',
      rank: '',
    }));
    const ranks = rankByDesc(rows, 'points');
    rows.forEach((r, i) => (r.rank = String(ranks[i])));
    return rows;
  }
  setScoreboard(rows: GridRow[]): void {
    const servers = this.setup();
    const out = rows.map((r, i) => ({ server: fmtServer(servers[i]?.num ?? 0, 'spaced'), points: r['points'] }));
    this.patch('kingdomScoreboard', out);
  }

  // ── Alliance points ─────────────────────────────────────────────────────────
  /** Rows = our 4 alliances (blue), plus the opponent's 4 (red) for prep events.
   * Tags auto-populate from Event Setup (locked); only points are editable;
   * colour is us-blue / opp-red; no rank (entry order is irrelevant). */
  private alliancePtsSides(): { tag: string; side: 'us' | 'opp' }[] {
    const sides: { tag: string; side: 'us' | 'opp' }[] = (this.ours()?.alliances ?? []).map(tag => ({
      tag,
      side: 'us',
    }));
    if (this.isPrep()) {
      const opp = this.opponents()[0]?.alliances ?? [];
      for (const tag of opp.slice(0, 4)) sides.push({ tag, side: 'opp' });
    }
    return sides;
  }
  alliancePtsRowCount(): number {
    return this.isPrep() ? 8 : 4;
  }
  alliancePtsRows(): GridRow[] {
    // Mid-edit buffer so a suffixed/decimal keystroke isn't reparsed mid-entry.
    const buf = this.alliancePtsBuf();
    if (buf) return buf;
    const sides = this.alliancePtsSides();
    const existing = (this.doc()['alliancePoints'] as Doc[] | undefined) ?? [];
    const ptsByTag = new Map(existing.map(r => [String(r['tag'] ?? ''), String(r['points'] ?? '')]));
    const count = this.alliancePtsRowCount();
    return Array.from({ length: count }, (_, i) => {
      const s = sides[i];
      return {
        color: s ? (s.side === 'us' ? US_BLUE : OPP_RED) : '#8a90a5',
        tag: s?.tag ?? '',
        points: ptsByTag.get(s?.tag ?? '') ?? '',
      };
    });
  }
  setAlliancePts(rows: GridRow[]): void {
    this.alliancePtsBuf.set(rows); // keep literal keystrokes until (re)load
    const sides = this.alliancePtsSides();
    // Normalise each entry to raw points: full digits or K/M/B shorthand (the
    // standard across every points editor). parseToUnit with unit=1 keeps a
    // bare full number as-is while scaling a suffix to absolute points.
    const toRaw = (v: unknown) => {
      const n = parseToUnit(v, 1);
      return Number.isFinite(n) ? n : 0;
    };
    const entries = rows.map((r, i) => ({
      tag: sides[i]?.tag ?? '',
      points: toRaw(r['points']),
      side: sides[i]?.side,
    }));
    this.patch('alliancePoints', entries);
    // TME's dashboard "Alliance Rankings" reads prep.ourRankings / oppRankings
    // (the normalizer re-ranks them), NOT alliancePoints — so for prep events we
    // ALSO mirror these points into those arrays as {tag, prepPoints}. Without
    // this the rankings card never updates after an edit.
    if (this.isPrep()) {
      const forSide = (side: 'us' | 'opp') =>
        entries.filter(e => e.side === side && e.tag).map(e => ({ tag: e.tag, prepPoints: e.points }));
      const prep = this.obj(this.doc()['prep']);
      this.patch('prep', { ...prep, ourRankings: forSide('us'), oppRankings: forSide('opp') });
    }
  }

  // ── Manual achievements ───────────────────────────────────────────────────────
  /** The achievement rows a dashboard can't derive from map/points (no `derive`),
   * pulled from the event's achievements widget config — these need per-occurrence
   * values entered here. `[]` when the event has no achievements widget. */
  readonly manualAchievements = computed<{ name: string; req: string; bool: boolean }[]>(() => {
    const cfg = this.cfg();
    for (const tab of cfg?.tabs ?? []) {
      for (const w of tab.widgets ?? []) {
        if (w.kind === 'achievements') {
          const list =
            (
              w.options as
                { achievements?: { name: string; req: string; derive?: string; bool?: boolean }[] } | undefined
            )?.achievements ?? [];
          return list.filter(a => !a.derive).map(a => ({ name: a.name, req: a.req, bool: !!a.bool }));
        }
      }
    }
    return [];
  });
  readonly hasBoolAchievement = computed(() => this.manualAchievements().some(a => a.bool));
  /** Live alliance tags (Event Setup) = the manual-achievement grid's columns. */
  private ourTags(): string[] {
    return this.ours()?.alliances ?? [];
  }
  achievementCols(): GridColumn[] {
    // bool achievements (Tower/Aaru) render as a checkbox per alliance cell;
    // numeric ones stay text inputs — both live in the same tag columns, so the
    // checkbox is decided per-ROW via the achievement name.
    const boolNames = new Set(
      this.manualAchievements()
        .filter(a => a.bool)
        .map(a => a.name),
    );
    const isBoolRow = (row: GridRow) => boolNames.has(String(row['name'] ?? ''));
    return [
      { key: 'name', label: 'Achievement', locked: true },
      ...this.ourTags().map(tag => ({ key: `tag_${tag}`, label: tag, width: '96px', checkbox: isBoolRow })),
    ];
  }
  achievementRows(): GridRow[] {
    const manual = this.obj(this.doc()['achievementsManual']);
    return this.manualAchievements().map(a => {
      const stored = this.obj(manual[a.name]);
      const row: GridRow = { name: a.name };
      for (const tag of this.ourTags()) {
        const v = stored[tag];
        row[`tag_${tag}`] = a.bool ? (v === true ? 'yes' : v === false ? 'no' : '') : v == null ? '' : String(v);
      }
      return row;
    });
  }
  setAchievements(rows: GridRow[]): void {
    const defs = new Map(this.manualAchievements().map(a => [a.name, a]));
    const out: Record<string, Record<string, number | boolean>> = {};
    for (const r of rows) {
      const def = defs.get(String(r['name'] ?? ''));
      if (!def) continue;
      const cells: Record<string, number | boolean> = {};
      for (const tag of this.ourTags()) {
        const raw = String(r[`tag_${tag}`] ?? '').trim();
        if (raw === '') continue;
        if (def.bool) {
          if (/^(y|yes|true|✓|1)$/i.test(raw)) cells[tag] = true;
          else if (/^(n|no|false|0)$/i.test(raw)) cells[tag] = false;
        } else {
          const n = Number(raw.replace(/[, ]/g, ''));
          if (Number.isFinite(n)) cells[tag] = n;
        }
      }
      if (Object.keys(cells).length) out[def.name] = cells;
    }
    this.patch('achievementsManual', out);
  }

  // ── Diplomacy / Rules of Engagement ──────────────────────────────────────────
  /** Opponent-server count = the fixed row count for the ROE grid. */
  readonly oppCount = computed(() => this.opponents().length);

  /** Front columns (Open Field, Farms, …) come from the event's roeTable widget
   * config so each KvK's ladder drives the editor; fall back to a sane default. */
  roeFronts(): { key: string; label: string }[] {
    const cfg = this.cfg();
    for (const tab of cfg?.tabs ?? []) {
      for (const w of tab.widgets ?? []) {
        if (w.kind === 'roeTable') {
          const cols = (w.options as { columns?: { key: string; label: string }[] } | undefined)?.columns;
          if (cols?.length) return cols;
        }
      }
    }
    return [
      { key: 'openField', label: 'Open Field' },
      { key: 'farms', label: 'Farms' },
      { key: 'citadels', label: 'Citadels' },
      { key: 'citiesGates', label: 'Cities / Gates' },
    ];
  }

  diplomacyCols(): GridColumn[] {
    const fronts: GridColumn[] = this.roeFronts().map(f => ({
      key: `front_${f.key}`,
      label: f.label,
      type: 'select',
      options: ['', 'fight'],
      width: '92px',
    }));
    return [
      { key: 'color', label: '', swatch: true, width: '46px' },
      { key: 'server', label: 'Server', locked: true },
      { key: 'alliances', label: 'Alliances', locked: true },
      { key: 'relation', label: 'Relation', type: 'select', options: ['ally', 'hostile', 'neutral'] },
      ...fronts,
    ];
  }

  diplomacyRows(): GridRow[] {
    const opps = this.opponents();
    const fronts = this.roeFronts();
    const existing = (this.doc()['diplomacy'] as Doc[] | undefined) ?? [];
    const bySrv = new Map(existing.map(r => [serverNumber(String(r['server'] ?? '')), r]));
    return opps.map(s => {
      const prior = bySrv.get(s.num);
      const relation = String(prior?.['relation'] ?? '');
      const priorFronts = prior?.['fronts'];
      const fights = (key: string): boolean => {
        if (priorFronts === 'all') return true;
        if (priorFronts === 'none' || priorFronts == null) return false;
        return Array.isArray(priorFronts) && (priorFronts as string[]).includes(key);
      };
      const row: GridRow = {
        color: cornerColor(s.corner).color,
        server: fmtServer(s.num, 'full'),
        alliances: s.alliances.join(', '),
        relation,
      };
      for (const f of fronts) row[`front_${f.key}`] = fights(f.key) ? 'fight' : '';
      return row;
    });
  }

  setDiplomacy(rows: GridRow[]): void {
    const opps = this.opponents();
    const fronts = this.roeFronts();
    this.patch(
      'diplomacy',
      rows.map((r, i) => {
        const s = opps[i];
        const relation = String(r['relation'] ?? '');
        const ally = relation.toLowerCase() === 'ally';
        const checked = fronts.filter(f => r[`front_${f.key}`] === 'fight').map(f => f.key);
        // ally → everywhere; all checked → 'all'; none → 'none'; else the list.
        const fightFronts: 'all' | 'none' | string[] =
          ally || checked.length === fronts.length ? 'all' : checked.length === 0 ? 'none' : checked;
        return {
          id: i + 1,
          server: fmtServer(s?.num ?? 0, 'spaced'),
          color: cornerColor(s?.corner ?? '').color,
          alliance: (s?.alliances ?? []).join(', ') || 'TBD',
          relation,
          ally,
          fronts: fightFronts,
          notes: relationNote(relation),
        };
      }),
    );
  }

  // ── Scouting ─────────────────────────────────────────────────────────────────
  scoutPlayerCols(tags: string[]): GridColumn[] {
    const opts = [...tags, 'Other', '-'];
    // No Rank column — the 15 rows ARE the ranking (row order = rank).
    return [
      { key: 'name', label: 'Name' },
      { key: 'alliance', label: 'Alliance', type: 'select', options: opts },
      { key: 'power', label: 'Power' },
      { key: 'merits', label: 'Merits' },
    ];
  }
  scoutServers(): {
    key: string;
    name: string;
    color: string;
    tags: string[];
    sdRank: string;
    alliances: GridRow[];
    players: GridRow[];
  }[] {
    const research = this.obj(this.doc()['research']);
    const rosterFor = (num: number): Doc => {
      if (num === this.ourNum) return this.obj(research['ours']);
      const opps = (research['opponents'] as Doc[] | undefined) ?? [];
      return this.obj(opps.find(o => serverNumber(String(o['server'] ?? '')) === num));
    };
    const ourNameByTag = new Map(this.ourRoster().map(a => [a.tag, a.name]));
    return this.setup().map(s => {
      const roster = rosterFor(s.num);
      const allianceRows = ((roster['alliances'] as Doc[] | undefined) ?? []).map(a => ({
        tag: String(a['tag'] ?? ''),
        name: String(a['name'] ?? ''),
        power: String(a['power'] ?? ''),
        merits: String(a['merits'] ?? ''),
        crossBorder: String(a['crossBorder'] ?? ''),
        rank: '',
      }));
      // Prefill blank rows with this server's known tags from Event Setup (and
      // our server's canonical names) so the admin isn't typing tags twice.
      s.alliances.forEach((tag, i) => {
        const r = allianceRows[i];
        if (r && !r.tag) {
          r.tag = tag;
          if (!r.name) r.name = ourNameByTag.get(tag) ?? '';
        } else if (!r) {
          allianceRows.push({
            tag,
            name: ourNameByTag.get(tag) ?? '',
            power: '',
            merits: '',
            crossBorder: '',
            rank: '',
          });
        }
      });
      while (allianceRows.length < 4)
        allianceRows.push({ tag: '', name: '', power: '', merits: '', crossBorder: '', rank: '' });
      const aRanks = rankByDesc(allianceRows, 'power');
      allianceRows.forEach((r, i) => (r['rank'] = String(aRanks[i])));

      const playerRows = ((roster['players'] as Doc[] | undefined) ?? []).map(p => ({
        name: String(p['name'] ?? ''),
        alliance: String(p['alliance'] ?? ''),
        power: String(p['power'] ?? ''),
        merits: String(p['merits'] ?? ''),
        rank: '',
      }));
      while (playerRows.length < 15) playerRows.push({ name: '', alliance: '', power: '', merits: '', rank: '' });
      const pRanks = rankByDesc(playerRows, 'power');
      playerRows.forEach((r, i) => (r['rank'] = String(pRanks[i])));

      return {
        key: s.num === this.ourNum ? 'ours' : `n${s.num}`,
        name: fmtServer(s.num, 'full'),
        color: this.serverColor(s),
        tags: s.alliances,
        sdRank: roster['sdRank'] != null ? String(roster['sdRank']) : '',
        alliances: allianceRows.slice(0, 4),
        players: playerRows.slice(0, 15),
      };
    });
  }
  /** Persist a server's Stellar Dynasty rank onto its research roster. Empty
   * clears it (null). Keyed 'ours' or 'n<num>' like the scouting grids. */
  setSdRank(key: string, value: string): void {
    const research = { ...this.obj(this.doc()['research']) };
    const n = value.trim() === '' ? null : Number(value.replace(/[^0-9]/g, ''));
    const sdRank = n != null && Number.isFinite(n) ? n : null;
    if (key === 'ours') {
      research['ours'] = { ...this.obj(research['ours']), sdRank };
    } else {
      const num = Number(key.slice(1));
      const opponents = [...((research['opponents'] as Doc[] | undefined) ?? [])];
      const idx = opponents.findIndex(o => serverNumber(String(o['server'] ?? '')) === num);
      if (idx >= 0) opponents[idx] = { ...this.obj(opponents[idx]), sdRank };
      else opponents.push({ server: fmtServer(num, 'spaced'), sdRank, alliances: [], players: [] });
      research['opponents'] = opponents;
    }
    this.patch('research', research);
  }
  setScoutGrid(key: string, which: 'alliances' | 'players', rows: GridRow[]): void {
    const research = { ...this.obj(this.doc()['research']) };
    const strip = (r: GridRow) => {
      const { rank, ...rest } = r; // rank is derived — don't persist
      void rank;
      return rest;
    };
    const payload = rows.map(strip);
    if (key === 'ours') {
      research['ours'] = { ...this.obj(research['ours']), [which]: payload };
    } else {
      const num = Number(key.replace('n', ''));
      const opps = Array.isArray(research['opponents']) ? [...(research['opponents'] as Doc[])] : [];
      let idx = opps.findIndex(o => serverNumber(String(o['server'] ?? '')) === num);
      if (idx < 0) {
        opps.push({ server: fmtServer(num, 'spaced') });
        idx = opps.length - 1;
      }
      opps[idx] = { ...this.obj(opps[idx]), server: fmtServer(num, 'spaced'), [which]: payload };
      research['opponents'] = opps;
    }
    this.patch('research', research);
  }

  // ── Server tiers (fixed labels) ──────────────────────────────────────────────
  /** The power-tier brackets are a FIXED game constant (100M+ … 600M+), not
   * user-editable — so always use the canonical six, ignoring any shorter list
   * a doc saved before 600M+ was added. Editing tiers re-persists all six. */
  private static readonly TIER_LABELS = ['100M+', '200M+', '300M+', '400M+', '500M+', '600M+'];
  private tierLabels(): string[] {
    const labels = this.obj(this.doc()['serverTiers'])['labels'] as string[] | undefined;
    // Keep stored labels only if they already cover all six brackets; otherwise
    // fall back to the canonical set so the 600M+ column always appears.
    return labels && labels.length >= EventDataEditorPage.TIER_LABELS.length
      ? labels
      : [...EventDataEditorPage.TIER_LABELS];
  }
  tierCols(): GridColumn[] {
    return [
      { key: 'color', label: '', swatch: true, width: '46px' },
      { key: 'server', label: 'Server', locked: true },
      ...this.tierLabels().map((l, i) => ({ key: `c${i}`, label: l })),
    ];
  }
  tierRows(): GridRow[] {
    const byServer = this.obj(this.obj(this.doc()['serverTiers'])['byServer']);
    return this.setup().map(s => {
      const counts = (byServer[fmtServer(s.num, 'spaced')] as number[] | undefined) ?? [];
      const row: GridRow = { color: this.serverColor(s), server: fmtServer(s.num, 'full') };
      this.tierLabels().forEach((_, i) => (row[`c${i}`] = counts[i] != null ? String(counts[i]) : ''));
      return row;
    });
  }
  setTiers(rows: GridRow[]): void {
    const servers = this.setup();
    const labels = this.tierLabels();
    const byServer: Doc = {};
    rows.forEach((r, i) => {
      const num = servers[i]?.num;
      if (!num) return;
      byServer[fmtServer(num, 'spaced')] = labels.map((_, j) => Number(r[`c${j}`]) || 0);
    });
    this.patch('serverTiers', { labels, byServer });
  }

  // ── Server depth (two grids: power, merits) ──────────────────────────────────
  private depthRanks(): number[] {
    const ranks = this.obj(this.doc()['serverDepth'])['ranks'] as number[] | undefined;
    return ranks?.length ? ranks : [1, 10, 50, 100, 200, 300];
  }
  depthCols(): GridColumn[] {
    return [
      { key: 'color', label: '', swatch: true, width: '46px' },
      { key: 'server', label: 'Server', locked: true },
      ...this.depthRanks().map((r, i) => ({ key: `r${i}`, label: `#${r}` })),
    ];
  }
  depthRows(metric: 'power' | 'merits'): GridRow[] {
    // Mid-edit: show the literal keystrokes so re-deriving from the doc can't
    // fight the cursor (e.g. a half-typed "300." would parse to NaN). Cleared on
    // (re)load, after which the stored value-in-millions drives display.
    const buf = this.depthBuf()[metric];
    if (buf) return buf;
    const byServer = this.obj(this.obj(this.doc()['serverDepth'])['byServer']);
    return this.setup().map(s => {
      const entry = this.obj(byServer[fmtServer(s.num, 'spaced')]);
      const vals = (entry[metric] as number[] | undefined) ?? [];
      const row: GridRow = { color: this.serverColor(s), server: fmtServer(s.num, 'full') };
      // Show the stored value as "###.##M" so the editor matches the dashboard;
      // parseToMillions first so legacy raw numbers (487000000) also display as
      // "487M" — re-saving then normalises them in the DB. Blank stays blank.
      this.depthRanks().forEach(
        (_, i) => (row[`r${i}`] = vals[i] != null ? formatMillions(parseToMillions(vals[i])) : ''),
      );
      return row;
    });
  }
  setDepth(metric: 'power' | 'merits', rows: GridRow[]): void {
    this.depthBuf.update(b => ({ ...b, [metric]: rows })); // remember literal text
    const servers = this.setup();
    const ranks = this.depthRanks();
    const cur = this.obj(this.doc()['serverDepth']);
    const byServer: Doc = { ...this.obj(cur['byServer']) };
    rows.forEach((r, i) => {
      const num = servers[i]?.num;
      if (!num) return;
      const name = fmtServer(num, 'spaced');
      const entry = this.obj(byServer[name]);
      // Normalise any entered format (###.## / ###.##M / ###,###,### / ######)
      // to the stored value-in-millions convention; blank/junk → 0.
      entry[metric] = ranks.map((_, j) => {
        const m = parseToMillions(r[`r${j}`]);
        return Number.isFinite(m) ? m : 0;
      });
      byServer[name] = entry;
    });
    this.patch('serverDepth', { ranks, byServer });
  }

  // ── Placer (DD) ──────────────────────────────────────────────────────────────
  placerRows(): GridRow[] {
    const tags = this.ours()?.alliances ?? [];
    const existing = (this.obj(this.doc()['placerGold'])['alliances'] as Doc[] | undefined) ?? [];
    const byTag = new Map(existing.map(a => [String(a['tag'] ?? ''), a]));
    const holdings = this.mapHoldings();
    return Array.from({ length: 4 }, (_, i) => {
      const tag = tags[i] ?? '';
      const a = this.obj(byTag.get(tag));
      const h = holdings.get(tag);
      const r: GridRow = { tag };
      // editable: flags + peaks
      for (const k of ['flags', 'flagsPeak', 'pillarsPeak']) {
        r[k] = a[k] == null ? '' : String(a[k]);
      }
      // derived (read-only) from the live map — empty map ⇒ 0s
      r['gatesZ1Z2'] = String(h?.gatesZ1Z2 ?? 0);
      r['gatesZ2Z2'] = String(h?.gatesZ2Z2 ?? 0);
      r['gatesZ2Z3'] = String(h?.gatesZ2Z3 ?? 0);
      r['pillars'] = String(h?.pillars ?? 0);
      r['genPerHour'] = h ? `+${h.placerPerHour.toLocaleString()}` : '0';
      return r;
    });
  }
  setPlacer(rows: GridRow[]): void {
    const tags = this.ours()?.alliances ?? [];
    const p = this.obj(this.doc()['placerGold']);
    const holdings = this.mapHoldings();
    const alliances = rows.map((r, i) => {
      const tag = tags[i] ?? '';
      const h = holdings.get(tag);
      return {
        tag,
        flags: Number(r['flags']) || 0,
        flagsPeak: Number(r['flagsPeak']) || 0,
        pillarsPeak: Number(r['pillarsPeak']) || 0,
        // persist the map-derived counts so the dashboard has a fallback when
        // it loads the doc before the map holdings resolve.
        pillarCities: h?.pillars ?? 0,
        gates: h?.gates ?? 0,
        gatesZ1Z2: h?.gatesZ1Z2 ?? 0,
        gatesZ2Z2: h?.gatesZ2Z2 ?? 0,
        gatesZ2Z3: h?.gatesZ2Z3 ?? 0,
      };
    });
    this.patch('placerGold', { ...p, alliances });
  }

  // ── Scouting CSV import ───────────────────────────────────────────────────────
  /** Columns for the scouting importer's ℹ popover + downloadable template. */
  readonly scoutImportColumns: ImportColumn[] = [
    { key: 'type', required: true, example: 'player', help: 'alliance | player' },
    { key: 'server', required: true, aliases: ['kingdom'], example: 'Era #38', help: 'Era #, E#, or just the number' },
    {
      key: 'name',
      required: true,
      aliases: ['player', 'ign'],
      example: 'Collin',
      help: 'player name, or alliance name for an alliance row',
    },
    {
      key: 'alliance',
      aliases: ['tag'],
      example: 'eRa',
      help: 'the tag; on player rows it must match that server’s known tags or it’s left blank',
    },
    { key: 'power', aliases: ['pwr'], example: '337M', help: 'accepts 1.2B / 337M / 278,136,398' },
    { key: 'merits', aliases: ['merit', 'kp'], example: '68M', help: 'accepts 1.2B / 68M / commas' },
  ];
  readonly scoutWarnings = signal<string[]>([]);
  readonly scoutImportMsg = signal<string | null>(null);

  importScoutingCsv(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // allow re-uploading the same file
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const servers: ScoutServer[] = this.scoutServers().map(s => ({
          num: serverNumber(s.name),
          key: s.key,
          tags: s.tags,
        }));
        const res = mergeScoutingCsv(this.doc(), String(reader.result ?? ''), servers);
        this.doc.set(res.doc);
        this.scoutWarnings.set(res.warnings);
        const touched = res.alliancesTouched + res.playersTouched;
        this.scoutImportMsg.set(
          touched > 0
            ? `✓ Imported ${res.playersTouched} player + ${res.alliancesTouched} alliance row(s) — review, then Save.`
            : 'No rows imported.',
        );
      } catch {
        this.scoutWarnings.set([]);
        this.scoutImportMsg.set('Could not parse that CSV.');
      }
    };
    reader.readAsText(file);
  }

  // ── save ─────────────────────────────────────────────────────────────────────
  async save(): Promise<void> {
    const id = this.occId();
    if (!id || this.saving()) return;
    this.saving.set(true);
    this.saveMsg.set(null);
    this.saveErr.set(false);
    // stamp the derived last-updated date on save
    const today = this.date() || new Date().toISOString().slice(0, 10);
    this.patch('kingdomPoints', { ...this.obj(this.doc()['kingdomPoints']), lastUpdated: today });
    const { error } = await this.events.saveDoc(id, this.doc());
    this.saving.set(false);
    if (error) {
      this.saveErr.set(true);
      this.saveMsg.set(`Save failed: ${error}`);
    } else {
      // Persisted to the DB → it's the new baseline, and the local draft is now
      // redundant; clear it. (Clearing baseline-first means the persist effect
      // sees doc==baseline and removes the key cleanly.)
      this.baseline.set(this.doc());
      this.discardDraft();
      this.saveMsg.set('✓ Saved — live on the dashboard now.');
    }
  }
}

/** Round to 3 decimals (prep points are in billions, e.g. 1.472). */
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

// ── draft diffing ────────────────────────────────────────────────────────────
/** Recursively drop "empty" values so a doc compares equal whether a field is
 * ABSENT or present-but-empty. Empty = undefined/null/''/[] /{}. This is what
 * makes toggling a control on→off (which leaves e.g. `blessings:{us:[],them:[]}`
 * where the saved doc had no `blessings` key) register as NO change — killing
 * the phantom "unsaved draft" banner. Returns undefined for an empty value. */
function canonical(v: unknown): unknown {
  if (v === null || v === undefined || v === '') return undefined;
  if (Array.isArray(v)) {
    const arr = v.map(canonical).filter(x => x !== undefined);
    return arr.length ? arr : undefined;
  }
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      const c = canonical(val);
      if (c !== undefined) out[k] = c;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return v;
}

/** Structural deep-equality for plain doc values (objects/arrays/primitives),
 * comparing CANONICAL forms (empty ≡ absent). Used to tell a real draft apart
 * from a byte-identical rebuild OR a toggled-then-untoggled control, so neither
 * produces a phantom "unsaved draft". Key ORDER is ignored. */
function docsEqual(a: unknown, b: unknown): boolean {
  return deepEqual(canonical(a), canonical(b));
}
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return a === b;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  const aArr = Array.isArray(a);
  const bArr = Array.isArray(b);
  if (aArr !== bArr) return false;
  if (aArr && bArr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const aKeys = Object.keys(ao);
  const bKeys = Object.keys(bo);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(bo, k)) return false;
    if (!deepEqual(ao[k], bo[k])) return false;
  }
  return true;
}

/** The top-level doc keys whose values differ between `base` and `draft`
 * (added, removed, or changed), comparing canonical forms. The basis for the
 * banner's change summary. */
function changedDocKeys(base: Record<string, unknown>, draft: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(base ?? {}), ...Object.keys(draft ?? {})]);
  const out: string[] = [];
  for (const k of keys) if (!docsEqual(base?.[k], draft?.[k])) out.push(k);
  return out;
}

/** Friendly section names for the doc keys the editor writes — so the draft
 * banner can say "Changes to: Scouting, Stage points" instead of raw keys.
 * Keys not listed here (e.g. schemaVersion) fold into a generic "other data". */
const DOC_KEY_LABELS: Record<string, string> = {
  eventConfig: 'Event setup',
  kingdomScoreboard: 'Kingdom points',
  kingdomPoints: 'Kingdom points',
  prep: 'Stage points',
  alliancePoints: 'Alliance points',
  research: 'Scouting',
  serverTiers: 'Server tiers',
  serverDepth: 'Server depth',
  placerGold: 'Placer economy',
  mapState: 'Map',
  invasionPlan: 'Invasion plan',
  purity: 'Bloodline Purity',
  blessings: 'Blessings',
  behemothStage: 'Current Behemoth',
  atkDef: 'Attack-Defense',
  result: 'Result',
  placement: 'Placement',
  star: 'Special-KvK flag',
};
