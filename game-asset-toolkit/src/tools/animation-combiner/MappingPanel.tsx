"use client";

import { useState } from "react";
import { Wand2 } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { buttonClass } from "@/components/tool/buttons";
import { Panel } from "@/tools/game-kit/ui";
import type { BoneMap, Slot } from "./retarget";

/** Slot lists kept here (not imported) so this panel does not pull in three.js before a file is dropped. */
const BODY: readonly Slot[] = [
  "hips", "spine", "chest", "upperChest", "neck", "head",
  "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand",
  "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand",
  "leftUpperLeg", "leftLowerLeg", "leftFoot", "leftToes",
  "rightUpperLeg", "rightLowerLeg", "rightFoot", "rightToes",
];
const FINGER_NAMES = ["Thumb", "Index", "Middle", "Ring", "Little"] as const;
const FINGERS: readonly Slot[] = (["left", "right"] as const).flatMap((side) => FINGER_NAMES.flatMap((finger) => [1, 2, 3].map((joint) => `${side}${finger}${joint}` as Slot)));
const GROUPS: readonly [string, readonly Slot[]][] = [["Body", BODY.slice(0, 6)], ["Left arm", BODY.slice(6, 10)], ["Right arm", BODY.slice(10, 14)], ["Left leg", BODY.slice(14, 18)], ["Right leg", BODY.slice(18, 22)]];

export const label = (slot: Slot) => {
  const words = slot.replace(/([A-Z])/g, " $1").replace(/(\d)/, " $1").toLowerCase().trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export interface MappedRig { key: string; label: string; bones: { name: string; depth: number }[]; map: BoneMap }

function SlotRow({ slot, rig, onChange }: { slot: Slot; rig: MappedRig; onChange: (slot: Slot, bone: string | undefined) => void }) {
  const id = `${rig.key}-${slot}`;
  return (
    <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-center gap-2">
      <label htmlFor={id} className="truncate text-xs text-muted-foreground">{label(slot)}</label>
      <select id={id} value={rig.map[slot] ?? ""} onChange={(event) => onChange(slot, event.target.value || undefined)} className="h-8 min-w-0 truncate rounded-lg border-2 border-border bg-background px-2 text-xs">
        <option value="">Not matched</option>
        {rig.bones.map((bone) => <option key={bone.name} value={bone.name}>{"  ".repeat(Math.min(bone.depth, 12))}{bone.name}</option>)}
      </select>
    </div>
  );
}

/**
 * Which bone plays each part of the body, for the character and for each
 * animation file. Matched automatically from each skeleton's shape; any
 * match can be changed by hand.
 */
export function MappingPanel({ rigs, onChange, onReset }: { rigs: MappedRig[]; onChange: (key: string, slot: Slot, bone: string | undefined) => void; onReset: (key: string) => void }) {
  const [current, setCurrent] = useState(rigs[0]?.key ?? "");
  const rig = rigs.find((item) => item.key === current) ?? rigs[0];
  if (!rig) return null;
  const body = BODY.filter((slot) => rig.map[slot]).length, fingers = FINGERS.filter((slot) => rig.map[slot]).length;
  return (
    <Panel title="Bone matching" actions={<button type="button" className={buttonClass("ghost", "sm")} onClick={() => onReset(rig.key)}><Wand2 className="h-3.5 w-3.5" aria-hidden />Match again</button>}>
      <div className="grid gap-3">
        <div className="grid gap-1">
          <label htmlFor="mapping-skeleton" className="text-xs font-medium text-foreground/85">Skeleton</label>
          <select id="mapping-skeleton" value={rig.key} onChange={(event) => setCurrent(event.target.value)} className="h-10 rounded-xl border-2 border-border bg-background px-3 text-sm">
            {rigs.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
          <p className="text-xs text-muted-foreground" role="status">{body} of {BODY.length} body parts and {fingers} of {FINGERS.length} finger joints matched{body < BODY.length ? "; unmatched parts keep their rest pose" : ""}.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {GROUPS.map(([title, slots]) => (
            <fieldset key={title} className="grid gap-1.5">
              <legend className="mb-1 text-xs font-semibold">{title}</legend>
              {slots.map((slot) => <SlotRow key={slot} slot={slot} rig={rig} onChange={(s, bone) => onChange(rig.key, s, bone)} />)}
            </fieldset>
          ))}
        </div>
        <AdvancedPanel title="Fingers" summary={`${fingers} of ${FINGERS.length} matched`}>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {FINGERS.map((slot) => <SlotRow key={slot} slot={slot} rig={rig} onChange={(s, bone) => onChange(rig.key, s, bone)} />)}
          </div>
        </AdvancedPanel>
      </div>
    </Panel>
  );
}
