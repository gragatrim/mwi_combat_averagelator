// Deterministic engine for one 120s Labyrinth encounter. Times are in ns.
// The JS adapter interns static gear and ability data in this arena.
typedef double D;
D io[900000];
extern D power(D);
#define ptr(j) (io + (int)(j))
#define floor __builtin_floor
#define ceil __builtin_ceil
static inline D min(D a, D b) { return a < b ? a : b; }
static inline D max(D a, D b) { return a > b ? a : b; }
enum {
  ACC,
  DMG,
  EVA,
  AS,
  CS,
  CR,
  CD,
  ARM,
  WATER,
  NATURE,
  FIRE,
  PHYS,
  WAMP,
  NAMP,
  FAMP,
  HEAL,
  TEN,
  THORNS,
  ETHORNS,
  RET,
  TAKEN,
  LIFE,
  HR,
  MR,
  HP,
  MP,
  EXPOSE,
  THREAT,
  NBUFF
};
enum {
  ACCURACY = 0,
  DAMAGE = 5,
  EVASION = 10,
  DEF = 15,
  RES = 16,
  AMP = 20,
  PEN = 24,
  MAXHP = 28,
  MAXMP,
  HPR,
  MPR,
  CRIT,
  CRITDMG,
  SPEED,
  CAST,
  HASTE,
  HPREG,
  MPREG,
  LEECH,
  MANA,
  THORN,
  ETHORN,
  HEALAMP,
  DT,
  TENACITY,
  PARRY,
  CURSE,
  FURY,
  WEAKEN,
  RIPPLE,
  BLOOM,
  BLAZE,
  AUTO,
  ABIL,
  RETR,
  FIN,
  SMITE,
  SHATTER,
  CONSIST,
  ECHO,
  FORT,
  NS
};
enum { ACTION, REGEN, EXPIRY, DOT, CURSEEND, WEAKEND, FURYEND, ENRAGE, AWAIT };
typedef struct {
  D time;
  int kind, side;
  D val, ticks, index;
} Event;
typedef struct {
  int id, tag, kind;
  D flat, ratio, end, cap;
} Buff;
typedef struct {
  D flat, ratio;
} Boost;
typedef struct {
  D s[NS], lv[7], interval;
  int style, element, bulwark;
  D hp, mp, maxhp, maxmp, stun, blind, silence;
  D acc[5], dmg[5], eva[5], res[4], amp[4], def, overall, crit, critdmg, cast, autoTime, taken,
      heal, ten, regen, mregen, steal, thorns[2], ret;
  D fury, curse, weaken, fort, expose, exposeEnd, exposeCap;
  int furyID, oom, num, dirty;
  D *ab[5], last[5], cd[5];
  Boost perm[NBUFF];
  Buff buffs[64];
} Unit;
static Event q[512];
static Unit units[2];
static int nq;
static D now;
// Match heap-js including right-child preference for equal times.
static void up(int i) {
  Event e = q[i];
  while (i) {
    int p = (i - 1) / 2;
    if (e.time >= q[p].time)
      break;
    q[i] = q[p];
    i = p;
  }
  q[i] = e;
}
static void push(Event e) {
  if (nq >= 512)
    __builtin_trap();
  q[nq] = e;
  up(nq++);
}
static void removeAt(int i) {
  if (i == --nq)
    return;
  q[i] = q[nq];
  if (i)
    up(i);
  Event e = q[i];
  for (int j = i * 2 + 1; j < nq; j = i * 2 + 1) {
    if (j + 1 < nq && q[j + 1].time <= q[j].time)
      j++;
    if (q[j].time >= e.time)
      break;
    q[i] = q[j];
    i = j;
  }
  q[i] = e;
}
static void cancel(int kind, int side) {
  for (int i = 0; i < nq; i++)
    if (q[i].kind == kind && q[i].side == side) {
      removeAt(i);
      return;
    }
}
static void event(int kind, int side, D delay, D val) {
  push((Event){now + delay, kind, side, val, 0, 0});
}
static void buff(Unit *u, int id, int tag, int k, D flat, D ratio, D duration, D cap) {
  int i = 0;
  while (i < u->num && u->buffs[i].id != id)
    ++i;
  if (i == 64)
    __builtin_trap();
  if (i == u->num) {
    u->num++;
    u->dirty = 1;
  }
  Buff *b = &u->buffs[i];
  if (!u->dirty && (flat != b->flat || ratio != b->ratio || k == EXPOSE))
    u->dirty = 1;
  *b = (Buff){id, tag, k, flat, ratio, now + duration, cap};
}
static void expire(Unit *u) {
  int j = 0;
  for (int i = 0; i < u->num; i++) {
    if (u->buffs[i].end <= now)
      continue;
    if (i != j)
      u->buffs[j] = u->buffs[i];
    j++;
  }
  if (j != u->num) {
    u->num = j;
    u->dirty = 1;
  }
}
// Keep dynamic changes separate from base equipment. A multi-buff action
// needs just one rebuild before the next read, and a stale expiry needs none.
static void update(Unit *u) {
  if (!u->dirty)
    return;
  u->dirty = 0;
  D *s = u->s, *lv = u->lv;
  Boost b[NBUFF];
  __builtin_memcpy(b, u->perm, sizeof b);
  D base[4], ev[5];
  for (int i = 0; i < 4; i++) {
    D x = 0.2 * lv[3] + s[RES + i];
    base[i] = x;
    u->res[i] = x + b[ARM + i].flat + x * b[ARM + i].ratio;
  }
  for (int i = 0; i < 5; i++) {
    D x = (10 + lv[3]) * (1 + s[EVASION + i]);
    ev[i] = x;
    u->eva[i] = x + b[EVA].flat + x * b[EVA].ratio;
  }
  u->expose = 0;
  u->fort = 0;
  D fury = 0;
  for (int i = 0; i < u->num; i++) {
    Buff *bf = &u->buffs[i];
    int k = bf->kind;
    if (k >= ARM && k <= FIRE) {
      int j = k - ARM;
      u->res[j] += bf->flat;
      u->res[j] += base[j] * bf->ratio;
      if (bf->id == 10)
        u->fort = bf->ratio;
    } else if (k == EVA) {
      for (int j = 0; j < 5; j++) {
        u->eva[j] += bf->flat;
        u->eva[j] += ev[j] * bf->ratio;
      }
    } else if (k == EXPOSE) {
      u->expose = bf->ratio;
      u->exposeEnd = bf->end;
      u->exposeCap = bf->cap;
    } else if (k == NBUFF)
      fury = bf->ratio;
    else {
      b[k].flat += bf->flat;
      b[k].ratio += bf->ratio;
    }
  }
  for (int i = 0; i < 5; i++) {
    u->acc[i] = (10 + lv[2]) * (1 + s[ACCURACY + i]) * (1 + b[ACC].ratio) * (1 + fury);
    u->dmg[i] =
        (10 + lv[i < 3 ? 4 : i + 2]) * (1 + s[DAMAGE + i]) * (1 + b[DMG].ratio) * (1 + fury);
  }
  u->def = (10 + lv[3]) * (1 + s[DEF]) * (1 + b[DMG].ratio) * (1 + fury);
  if (u->bulwark)
    u->dmg[2] += u->def;
  u->overall = (u->res[0] + (u->res[1] + u->res[2] + u->res[3]) / 3) / 2;
  for (int i = 0; i < 4; i++)
    u->amp[i] = s[AMP + i] + b[PHYS + i].flat;
  u->crit = s[CRIT] + b[CR].flat;
  u->critdmg = s[CRITDMG] + b[CD].flat;
  u->cast = s[CAST] + b[CS].flat + lv[2] / 2000;
  u->autoTime = u->interval / (1 + lv[2] / 2000) / (1 + s[SPEED]) / (1 + b[AS].ratio);
  u->taken = s[DT] + b[TAKEN].flat;
  u->heal = 1 + (s[HEALAMP] + b[HEAL].flat);
  u->ten = 100 / (100 + (s[TENACITY] + b[TEN].flat));
  u->regen = s[HPREG] + s[HPREG] * b[HR].ratio + b[HR].flat;
  u->mregen = s[MPREG] + s[MPREG] * b[MR].ratio + b[MR].flat;
  u->steal = s[LEECH] + b[LIFE].flat;
  u->thorns[0] = s[THORN] + b[THORNS].flat;
  u->thorns[1] = s[ETHORN] + b[ETHORNS].flat;
  u->ret = s[RETR] + b[RET].flat;
}
// The two input rows start with skill levels, weapon style, damage type and
// attack interval. The monster then provides its stats and ability offsets.
// The player provides a bulwark flag, permanent bonuses and talisman stats.
static void init(int side) {
  Unit *u = units + side;
  D *p = ptr(io[2 + side]);
  __builtin_memset(u, 0, __builtin_offsetof(Unit, buffs));
  __builtin_memcpy(u->lv, p, sizeof u->lv);
  u->style = p[7];
  u->element = p[8];
  u->interval = p[9];
  if (side)
    __builtin_memcpy(u->s, p + 10, sizeof u->s);
  else {
    u->bulwark = p[10];
    __builtin_memcpy(u->perm, p + 11, sizeof u->perm);
    for (int i = 0; i < io[4]; i++) {
      D *it = ptr(io[10 + i]);
      for (int j = 0; j < NS; j++)
        u->s[j] += it[j];
    }
    for (int j = 0; j < NS; j++)
      u->s[j] += p[11 + 2 * NBUFF + j];
    u->s[HPREG] += .01;
    u->s[MPREG] += .01;
  }
  u->hp = u->maxhp = floor((10 * (10 + u->lv[0]) + (u->s[MAXHP] + u->perm[HP].flat)) *
                           (1 + (u->s[HPR] + u->perm[HP].ratio)));
  u->mp = u->maxmp = floor((10 * (10 + u->lv[1]) + (u->s[MAXMP] + u->perm[MP].flat)) *
                           (1 + (u->s[MPR] + u->perm[MP].ratio)));
  u->dirty = 1;
  update(u);
  for (int i = 0; i < 5; i++) {
    int idx = side ? p[10 + NS + i] : io[5 + i];
    if (!idx)
      continue;
    D *a = u->ab[i] = ptr(idx);
    u->cd[i] = u->s[HASTE] > 0 ? a[1] * 100 / (100 + u->s[HASTE]) : a[1];
    u->last[i] = side ? -floor(u->cd[i] * a[3]) : -9007199254740991.;
  }
}
// Only two living units. CC delays actions in this simulator, so the
// dead-unit and boolean CC conditions stay at zero while selecting an action.
static int trigger(Unit *u, Unit *t, D *a) {
  D *tr = a + 6;
  for (int i = 0; i < a[4]; i++, tr += 4) {
    Unit *w = tr[0] ? t : u;
    int k = tr[1], cmp = tr[2];
    D v = 0;
    switch (k) {
    case 0:
      v = w->hp;
      break;
    case 1:
      v = w->maxhp - w->hp;
      break;
    case 2:
      v = w->mp;
      break;
    case 3:
      v = w->maxmp - w->mp;
      break;
    case 4:
      v = w->hp / w->maxhp * 100;
      break;
    case 5:
      v = w->hp > 0;
      break;
    default:
      // Negative codes match a unique buff. Positive tags match buff families.
      if (k < 0 || k >= 70)
        for (int j = 0; j < w->num; j++)
          if (w->buffs[j].tag == k || w->buffs[j].id == -k) {
            v = 1;
            break;
          }
    }
    if (cmp == 0 ? v < tr[3] : cmp == 1 ? v > tr[3] : cmp == 2 ? v != 0 : v == 0)
      return 0;
  }
  return 1;
}
static void schedule(int side) {
  Unit *u = units + side, *t = units + !side;
  update(u);
  for (int i = 0; i < 5; i++) {
    D *a = u->ab[i];
    if (!a || u->last[i] + u->cd[i] > now || !trigger(u, t, a))
      continue;
    if (u->mp < a[0]) {
      u->oom = 1;
      break;
    }
    event(ACTION, side, a[2] / (1 + u->cast) + (u->stun + u->silence), i);
    u->stun = u->silence = 0;
    u->oom = 0;
    return;
  }
  event(ACTION, side, u->autoTime + (u->stun + u->blind), -1);
  u->stun = u->blind = 0;
}
static inline D mitigate(D roll, D crit, D r, D pen, D shatter) {
  if (r <= 0)
    return roll * ((100 - r) / 100);
  D base = 100 / (100 + r / (1 + max(0, pen)));
  if (!shatter || !crit)
    return roll * base;
  return (roll - crit) * base + crit * (100 / (100 + r / (1 + max(0, pen + shatter))));
}
// Accuracy and evasion usually stay constant for many attacks. Cache the
// exact Math.pow(x, 1.4) result to avoid repeated crossings into JavaScript.
// The table is direct-mapped. A collision only replaces a cached value.
typedef struct { D input, result; } PowerEntry;
static PowerEntry powers[4096];
static D ratingPower(D x) {
  union { D value; unsigned long long bits; } key = { .value = x };
  unsigned hash = (key.bits >> 41) ^ (key.bits >> 29) ^ (key.bits >> 17);
  PowerEntry *entry = powers + (hash & 4095);
  if (entry->input != x)
    *entry = (PowerEntry){x, power(x)};
  return entry->result;
}
static D chance(D a, D b) {
  D ap = ratingPower(a);
  return ap / (ap + ratingPower(b));
}
static D smite(Unit *u, Unit *t) { return 1 + u->s[SMITE] * min(1, t->maxhp / 10000); }
static void applyBuffs(int side, D *e, D scale) {
  Unit *u = units + side;
  D *b = e + 19;
  for (int j = 0; j < e[18]; j++, b += 10) {
    D factor = (e[0] == 0 || b[8]) ? scale : 1;
    if (b[8] && scale <= 0)
      continue;
    if (b[6] >= 0)
      factor *= 1 + u->lv[(int)b[6]] * b[7];
    buff(u, b[0], b[1], b[2], b[3] * factor, b[4] * (e[0] == 0 ? scale : 1), b[5], b[9]);
    event(EXPIRY, side, b[5], 0);
  }
}
static D attack(int side, D *e, D weight, int counter, int echo) {
  Unit *u = units + side, *t = units + !side;
  if (t->hp <= 0)
    return 0;
  D *s = u->s, *z = t->s;
  if (z[FORT])
    for (int j = 0; j < t->num; j++)
      if (t->buffs[j].id == 10 && t->buffs[j].end <= now) {
        expire(t);
        break;
      }
  update(u);
  update(t);
  int style = e ? e[1] : u->style, d = e ? e[2] : u->element;
  D prob = counter ? weight : weight * (1 - z[PARRY]);
  D hit = chance(u->acc[style] * (e ? 1 + e[5] : 1), t->eva[style]);
  D crit = min(1, (style == 3 ? .3 * hit : 0) + u->crit), f = echo ? .5 : 1;
  D flat = e ? e[3] * f : 0, ratio = e ? e[4] * f : 1,
    extra = e ? e[6] * f * u->res[0] + e[7] * f * u->overall : 0;
  D lo = (1 + u->amp[d]) * (1 + flat + extra),
    hi = (1 + u->amp[d]) * (ratio * u->dmg[style] + flat + extra);
  if (!e && s[CONSIST] > 0)
    lo = max(lo, hi * s[CONSIST]);
  D critical = hi * (1 + u->critdmg);
  D avg = (1 - crit) * ((lo + hi) / 2) + crit * critical;
  D raw = avg * (1 + t->taken) * smite(u, t);
  if (e)
    raw *= 1 + s[ABIL];
  else
    raw += raw * s[AUTO];
  if (s[FIN] > 0 && t->hp < t->maxhp * .5)
    raw *= 1 + s[FIN];
  D part = s[SHATTER] && avg > 0 ? raw * (crit * critical / avg) : 0;
  D dmg = max(0, hit * ceil(mitigate(raw, part, t->res[d], s[PEN + d], s[SHATTER])));
  D tc = max(0, min(1, t->crit)), reflect = 0;
  if (t->thorns[d != 0] > 0 && t->res[d] > -99) {
    D th = (1 + u->taken) * t->def * (1 + t->res[d] / 100) * t->thorns[d != 0];
    D boosted = th * (1 + t->amp[d]) * smite(t, u);
    D cv = tc * boosted * (1 + t->critdmg);
    reflect = min(u->hp, ceil(mitigate((1 - tc) * (1 + boosted) / 2 + cv, cv, u->res[d], z[PEN + d],
                                       z[SHATTER])));
  }
  if (t->ret > 0) {
    D pr = min(raw, t->def * 5);
    D low = (1 + u->taken) * t->ret * pr, high = (1 + u->taken) * t->ret * (t->def + pr);
    D boost = (1 + t->amp[0]) * smite(t, u), cv = boost * tc * high * (1 + t->critdmg);
    reflect +=
        chance(t->acc[2], u->eva[2]) * min(u->hp, mitigate(boost * (1 - tc) * (low + high) / 2 + cv,
                                                           cv, u->res[0], z[PEN], z[SHATTER]));
  }
  if (z[FORT] && !counter && prob > 0) {
    D v = min(3 * z[FORT], t->fort + z[FORT] * prob);
    for (int i = 0; i < 4; i++)
      buff(t, 10 + i, 0, ARM + i, 0, v, 5e9, 0);
    event(EXPIRY, !side, 5e9, 0);
    update(t);
  }
  if (t->expose && t->exposeEnd > now) {
    D shred = t->expose * max(0, t->overall) / 100;
    if (t->exposeCap > 0)
      shred = min(t->exposeCap, shred);
    if (shred > 0) {
      for (int i = 0; i < 4; i++)
        buff(u, 20 + i, 0, ARM + i, 0, -shred, 6e9, 0);
      event(EXPIRY, side, 6e9, 0);
    }
  }
  D actual = min(t->hp, dmg * prob);
  t->hp -= actual;
  if (reflect > 0)
    u->hp -= min(u->hp, reflect * prob);
  if (counter)
    return actual;
  if (e) {
    if (e[8] > 0)
      u->hp = min(u->maxhp, u->hp + e[8] * dmg * u->heal * weight * (1 - z[PARRY]));
    if (!echo) {
      if (e[18] && hit > 0)
        applyBuffs(!side, e, hit * weight);
      if (e[9] > 0 && dmg > 0)
        push((Event){now + 3e9, DOT, !side, dmg * e[9] * weight, e[10], 1});
      t->stun += hit * e[11] * t->ten * e[12] * weight;
      t->blind += hit * e[13] * t->ten * e[14] * weight;
      t->silence += hit * e[15] * t->ten * e[16] * weight;
    }
  } else {
    D steal = u->steal * dmg;
    if (z[PARRY] > 0 && t->hp > 0)
      attack(!side, 0, z[PARRY], 1, 0);
    if (steal > 0)
      u->hp = min(u->maxhp, u->hp + steal * prob);
    if (s[MANA] > 0)
      u->mp = min(u->maxmp, u->mp + s[MANA] * dmg * prob);
  }
  if (s[CURSE] > 0 && hit > 0) {
    cancel(CURSEEND, !side);
    t->curse = min(t->curse + (hit * s[CURSE] / s[CURSE]) * weight, 5);
    buff(t, 1, 70, TAKEN, s[CURSE] * t->curse, 0, 15e9, 0);
    event(CURSEEND, !side, 15e9, 0);
  }
  if (z[WEAKEN] > 0) {
    cancel(WEAKEND, side);
    u->weaken = min((u->weaken + weight - 1) + 1, 5);
    buff(u, 2, 71, DMG, 0, -z[WEAKEN] * u->weaken, 15e9, 0);
    event(WEAKEND, side, 15e9, 0);
  }
  if (!e && s[FURY] > 0) {
    D amount = floor(.5 + (hit * min(u->fury + 1, 5) + (1 - hit) * floor(u->fury / 2)));
    u->furyID++;
    if (amount > 0) {
      event(FURYEND, side, 15e9, u->furyID);
      if (amount != u->fury)
        buff(u, 3, 72, NBUFF, 0, amount * s[FURY], 15e9, 0);
    } else {
      for (int i = 0; i < u->num; i++)
        if (u->buffs[i].id == 3) {
          for (int j = i + 1; j < u->num; j++)
            u->buffs[j - 1] = u->buffs[j];
          u->num--;
          u->dirty = 1;
          break;
        }
    }
    u->fury = amount;
  }
  return actual;
}
static void use(int side, D *a, D weight, int echo) {
  Unit *u = units + side;
  D *e = a + 6 + 4 * (int)a[4], total = 0;
  for (int i = 0; i < a[5]; i++, e += 19 + 10 * (int)e[18]) {
    int kind = e[0];
    if (kind == 0)
      total += attack(side, e, weight, 0, echo);
    else if (kind == 2 && u->hp > 0) {
      update(u);
      D f = echo ? .5 : 1;
      D amount = (u->heal * (1 + e[3] * f) + u->heal * (e[4] * f * u->dmg[4] + e[3] * f)) / 2;
      u->hp = min(u->maxhp, u->hp + amount * weight);
    } else if (!echo) {
      if (kind == 1)
        applyBuffs(side, e, total);
      else if (kind == 3)
        u->hp -= floor(u->hp * e[17]);
    }
  }
}
static int unsupported;
static void action(int side, int index) {
  Unit *u = units + side;
  if (index < 0)
    attack(side, 0, 1, 0, 0);
  else {
    D *a = u->ab[index];
    if (u->mp >= a[0]) {
      u->mp -= a[0];
      u->last[index] = now;
      use(side, a, 1, 0);
      if (u->s[BLAZE] > 0)
        use(side, ptr(io[0]), u->s[BLAZE], 0);
      if (u->s[BLOOM] > 0)
        use(side, ptr(io[1]), u->s[BLOOM], 0);
      if (u->s[ECHO] > 0 && u->hp > 0)
        use(side, a, min(1, u->s[ECHO]), 1);
      D rip = u->s[RIPPLE];
      if (rip > 0) {
        u->mp = min(u->maxmp, u->mp + rip * 10);
        for (int i = 0; i < 5; i++)
          if (u->ab[i] && u->last[i] && u->last[i] + u->ab[i][1] > now)
            u->last[i] = max(u->last[i] - rip * 1e9 * 2, now - u->ab[i][1]);
      }
      // Best abilities can include monster-only Promote. Defer a cast to
      // the general simulator, which handles changing units mid-encounter.
      if (a[5] && a[6 + 4 * (int)a[4]] == 5) {
        unsupported = 1;
        return;
      }
    }
  }
  if (units[0].hp > 0 && units[1].hp > 0)
    schedule(side);
}
D fight(void) {
  unsupported = 0;
  nq = 0;
  now = 0;
  init(0);
  init(1);
  event(REGEN, 0, 10e9, 0);
  event(ENRAGE, 1, 60e9, 0);
  schedule(0);
  schedule(1);
  for (int iter = 0; iter < 20000 && nq; iter++) {
    Event e = q[0];
    removeAt(0);
    now = e.time;
    if (now > 120e9)
      return 0;
    Unit *u = units + e.side;
    switch (e.kind) {
    case ACTION:
      action(e.side, e.val);
      if (unsupported)
        return -2;
      break;
    case REGEN:
      update(u);
      u->hp = min(u->maxhp, u->hp + floor(u->maxhp * u->regen));
      u->mp = min(u->maxmp, u->mp + floor(u->maxmp * u->mregen));
      if (u->oom)
        event(AWAIT, 0, 0, 0);
      event(REGEN, 0, 10e9, 0);
      break;
    case DOT:
      u->hp -= floor(e.index * e.val / e.ticks) - floor((e.index - 1) * e.val / e.ticks);
      if (e.index < e.ticks) {
        e.index++;
        e.time += 3e9;
        push(e);
      }
      break;
    case CURSEEND:
      u->curse = 0;
      expire(u);
      break;
    case WEAKEND:
      u->weaken = 0;
      expire(u);
      break;
    case FURYEND:
      if (e.val == u->furyID) {
        u->fury = 0;
        expire(u);
      }
      break;
    case AWAIT:
    case ENRAGE:
      // Kept for heap tie order. An attack is already queued during OOM,
      // and Lab enrage time exceeds 120 s (checked in the bridge).
      break;
    case EXPIRY:
      expire(u);
      break;
    }
    if (units[1].hp <= 0)
      return now;
    if (units[0].hp <= 0)
      return 0;
  }
  return -1;
}
