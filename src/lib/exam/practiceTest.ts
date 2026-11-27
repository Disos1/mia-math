/**
 * מבחן ניסיון — a practice midterm: 20 questions in the poster's proportions.
 *
 * Questions come from the same generators as practice: abstract layer, each
 * with a worked solution for the review, never a two-option item. Within a
 * topic the skills rotate, so a 3-question topic asks three different things.
 * Avoids items she saw recently, like practice.
 */
import type { PracticeItem } from '../../types';
import { getItemPool } from '../items';
import { makeRng, hashString } from '../items/rng';
import type { Exam } from './midterm';

export interface TestQuestion {
  item:  PracticeItem;
  topic: number;
}

export function composePracticeTest(exam: Exam, opts: { seed: string; recentIds?: Set<string> }): TestQuestion[] {
  const rng = makeRng(hashString(opts.seed));
  const recentIds = opts.recentIds ?? new Set<string>();
  const out: TestQuestion[] = [];
  const used = new Set<string>();

  for (const topic of exam.topics) {
    // Rotate the starting skill per test so two tests ask different parts.
    const start = Math.floor(rng() * topic.skills.length);
    const skills = [...topic.skills.slice(start), ...topic.skills.slice(0, start)];
    let k = 0, guard = 0;
    while (out.filter(q => q.topic === topic.n).length < topic.testItems && guard++ < 50) {
      const skill = skills[k++ % skills.length];
      const pool = getItemPool(skill, { count: 40, recentIds, rng })
        .filter(it => it.cpaLayer === 'abstract' && !used.has(it.itemId) && (it.steps?.length ?? 0) > 0)
        // No yes/no or this-or-that buttons: a 50/50 guess says nothing about readiness.
        .filter(it => it.answerMode === 'keypad' || new Set(it.options.map(String)).size >= 3);
      // A test question, not a warm-up: prefer the harder half of the pool.
      const pick = pool.find(it => it.difficulty >= 2) ?? pool[0];
      if (!pick) continue;
      used.add(pick.itemId);
      out.push({ item: pick, topic: topic.n });
    }
  }

  // Mixed order, like a real paper — but never two of one topic back to back
  // when it can be avoided.
  const shuffled = [...out].sort(() => rng() - 0.5);
  for (let i = 1; i < shuffled.length; i++) {
    if (shuffled[i].topic !== shuffled[i - 1].topic) continue;
    const j = shuffled.findIndex((q, x) => x > i && q.topic !== shuffled[i - 1].topic);
    if (j > 0) [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}
