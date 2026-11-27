import { describe, expect, it } from 'vitest';
import { isEmptyPromise } from '../../worker/honesty';
import { applyEdit, editReply, wantsSiteEdit } from '../../worker/siteedit';
import { cleanSite } from '../../worker/modules';

describe('honesty: an empty promise is caught, an offer is not', () => {
  it('catches «понял, сделаю» with nothing made', () => {
    expect(isEmptyPromise('Понял, сделаю зелёный цвет и раздел «Десерты». На холсте появится новая версия.')).toBe(true);
    expect(isEmptyPromise('Я подготовлю структуру CRM для салона.')).toBe(true);
    expect(isEmptyPromise("Sure, I'll prepare the plan and send it.")).toBe(true);
    expect(isEmptyPromise('Займусь этим в фоне, прогресс будет в чате.')).toBe(true);
  });
  it('lets offers, questions and long answers through', () => {
    expect(isEmptyPromise('Если хотите, сделаю ещё версию на английском.')).toBe(false);
    expect(isEmptyPromise('Могу подготовить договор — сказать?')).toBe(false);
    expect(isEmptyPromise('Сделать вам калькулятор?')).toBe(false);
    expect(isEmptyPromise('Итог: 17 500 грн прибыли. ' + 'Подробно по месяцам. '.repeat(40) + 'Добавлю график, если нужно.')).toBe(false);
    expect(isEmptyPromise('Столица Франции — Париж.')).toBe(false);
  });
});

describe('site edit by words', () => {
  const old = cleanSite({ title: 'Кофейня Зерно', sub: 'Кофе у дома', about: 'Варим кофе', services: ['Эспрессо — 50 грн', 'Капучино — 70 грн'], cta: 'Заказать', color: '#4a3728' }, 'ru');
  it('knows an edit wish', () => {
    expect(wantsSiteEdit('Сделай цвет сайта зелёным и добавь раздел «Десерты»')).toBe(true);
    expect(wantsSiteEdit('Поменяй заголовок на «Лучший кофе района»')).toBe(true);
    expect(wantsSiteEdit('Сделай новый сайт для пекарни')).toBe(false);
    expect(wantsSiteEdit('Сколько стоит кофе?')).toBe(false);
  });
  it('applies only real changes and keeps the rest', () => {
    const r = applyEdit(old, { color: '#2e7d32', services: ['Эспрессо — 50 грн', 'Капучино — 70 грн', 'Десерты — чизкейк и круассаны'], said: 'Зелёный цвет и десерты' });
    expect(r.site.color).toBe('#2e7d32');
    expect(r.site.services).toEqual(['Эспрессо', 'Капучино', 'Десерты']);
    expect(r.site.details?.[2]).toBe('чизкейк и круассаны');
    expect(r.site.title).toBe('Кофейня Зерно');
    expect(r.changed.sort()).toEqual(['color', 'services']);
  });
  it('reports no change when the model returns the same page or garbage', () => {
    expect(applyEdit(old, {}).changed).toEqual([]);
    expect(applyEdit(old, { color: 'green' }).changed).toEqual([]); // not a hex: ignored, not «done»
    expect(applyEdit(old, { title: 'Кофейня Зерно' }).changed).toEqual([]);
  });
  it('says what changed, with the address and undo', () => {
    const t = editReply('ru', 'https://vaxogroup.com/s/x', ['color', 'services'], '');
    expect(t).toContain('цвет, услуги и разделы');
    expect(t).toContain('https://vaxogroup.com/s/x');
    expect(t).toContain('Истории версий');
  });
});

describe('honesty: a long list of promises', () => {
  it('catches «Что я сделаю сейчас: 1. Обновлю…»', () => {
    expect(isEmptyPromise('Я понял задачу. ' + 'Подберу оттенок. '.repeat(30) + 'Что я сделаю сейчас: 1. Обновлю стиль. 2. Подготовлю раздел.')).toBe(true);
  });
});

describe('edit wishes seen live 27.11', () => {
  it('title and «на моём сайте»', () => {
    expect(wantsSiteEdit('Поменяй заголовок сайта на «Кофейня Зерно — кофе у дома»')).toBe(true);
    expect(wantsSiteEdit('Поменяй на моём сайте цвет на зелёный и добавь раздел Десерты')).toBe(true);
  });
});

import { isFalseClaim } from '../../worker/honesty';
describe('honesty: a false «done»', () => {
  it('catches claims of work on the site or canvas', () => {
    expect(isFalseClaim('Что я сделал: 1. Обновил цветовую схему на сайте. Всё готово в первой вкладке на «холсте».')).toBe(true);
    expect(isFalseClaim('Понял, изменил заголовок. Обновление уже применено в настройках вашего сайта.')).toBe(true);
  });
  it('lets real content through', () => {
    expect(isFalseClaim('Столица Франции — Париж.')).toBe(false);
    expect(isFalseClaim('Вот план на неделю: понедельник — кардио, вторник — силовая.')).toBe(false);
  });
});

import { wantsUndo } from '../../worker/siteedit';
describe('live check 27.11: revert and Cyrillic claims', () => {
  it('a false «готово» about the site is caught (Cyrillic word end)', () => {
    expect(isFalseClaim('Готово, основной цвет сайта снова зелёный #2e7d32.')).toBe(true);
  });
  it('«верни цвет зелёный» is an edit, «верни как было» is an undo', () => {
    expect(wantsSiteEdit('Верни цвет сайта зелёный #2e7d32')).toBe(true);
    expect(wantsUndo('Верни цвет сайта зелёный #2e7d32')).toBe(false);
    expect(wantsUndo('Отмени последнюю правку на сайте')).toBe(true);
    expect(wantsUndo('Верни сайт как было')).toBe(true);
  });
});
