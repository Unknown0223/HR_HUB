import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { vacancyViewFromParam } from './vacancy-view';

describe('vacancy view', () => {
  it('keeps the grid when the address has no list view', () => {
    assert.equal(vacancyViewFromParam(null), 'grid');
    assert.equal(vacancyViewFromParam('grid'), 'grid');
    assert.equal(vacancyViewFromParam('cards'), 'grid');
  });

  it('opens the vacancy list only for the list view', () => {
    assert.equal(vacancyViewFromParam('list'), 'list');
  });
});
