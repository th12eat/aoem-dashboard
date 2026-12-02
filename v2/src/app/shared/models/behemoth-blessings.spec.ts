import { describe, it, expect } from 'vitest';
import { blessSetNode, blessStepTree, BLESS_STEPS } from './behemoth-blessings';

describe('blessStepTree', () => {
  it('mirrors BLESS_STEPS as rows of 1-2 resolved nodes', () => {
    const tree = blessStepTree();
    expect(tree.length).toBe(BLESS_STEPS.length);
    expect(tree.map(step => step.map(n => n.id))).toEqual(BLESS_STEPS);
    // first step is Wild Damage Increase I
    expect(tree[0][0]).toMatchObject({ id: 'dmg1', name: 'Wild Damage Increase', tier: 'I' });
  });
});

describe('blessSetNode (prereq-enforcing toggle)', () => {
  it('enabling a deep node auto-fills every prior step', () => {
    // fort2 is in the last-but-one step; turning it on pulls in all prereqs.
    const owned = blessSetNode([], 'fort2', true);
    // everything in steps before fort2's step must be present
    expect(owned).toContain('dmg1'); // step 0
    expect(owned).toContain('atk1'); // step 1
    expect(owned).toContain('hoof1'); // same step as fort1 (step 5), a prereq step of fort2
    expect(owned).toContain('fort2');
    // dmg2 is the FINAL step, after fort2 — not pulled in
    expect(owned).not.toContain('dmg2');
  });

  it('disabling a node drops every later step but keeps same-step siblings', () => {
    // own through atk2/def2 (step 6): fill it fully first.
    let owned = blessSetNode([], 'atk2', true);
    owned = blessSetNode(owned, 'def2', true);
    expect(owned).toContain('def2');
    // turn OFF atk1 (step 1) — everything after step 1 must drop; def1 (same
    // step as atk1) stays.
    const after = blessSetNode(owned, 'atk1', false);
    expect(after).not.toContain('atk1');
    expect(after).toContain('def1'); // same-step sibling survives
    expect(after).not.toContain('atk2'); // later step dropped
    expect(after).not.toContain('def2');
    expect(after).not.toContain('hp1'); // step 2, later → dropped
  });

  it('returns the list in canonical node order', () => {
    const owned = blessSetNode(['def1', 'dmg1', 'atk1'], 'dmg1', true);
    // canonical order starts dmg1, atk1, def1 (BLESS_STEPS flattened)
    expect(owned.slice(0, 3)).toEqual(['dmg1', 'atk1', 'def1']);
  });
});
