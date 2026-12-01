import { expect } from 'chai';
import type { AdapterClassDefinition } from './lib/library';
import { Library } from './lib/library';
import { scrollTo } from './lib/scroll';
import { genericStateObjects } from './lib/definition';

describe('Library', () => {
    const written: { [id: string]: any } = {};
    const objects: { [id: string]: any } = {};
    const adapter = {
        name: 'tagesschau',
        instance: 0,
        FORBIDDEN_CHARS: /[^._\-/ :!#$%&()+=@^{}|~\p{Ll}\p{Lu}\p{Nd}]+/gu,
        extendObject: async (id: string, obj: any) => void (objects[id] = obj),
        getObjectAsync: async (id: string) => objects[id],
        setState: async (id: string, state: any) => void (written[id] = state.val),
    };
    let library: Library;

    beforeEach(() => {
        for (const o of [written, objects]) {
            Object.keys(o).forEach(k => delete o[k]);
        }
        library = new Library(adapter as unknown as AdapterClassDefinition);
    });

    it('keeps false and 0 as known values', async () => {
        await library.initStates({
            'tagesschau.0.a': { val: false, ts: 1, ack: true },
            'tagesschau.0.b': { val: 0, ts: 1, ack: true },
        });
        expect(library.readdb('a')?.val).to.equal(false);
        expect(library.readdb('b')?.val).to.equal(0);
    });

    it('resets outdated values, but no user settings', async () => {
        await library.writedp('news.x.title', 'old', genericStateObjects.default);
        await library.writedp('news.x.controls.scrollStep', 7, genericStateObjects.scrollStep);
        await library.garbageColleting('news.x.', -1000);
        expect(written['news.x.title']).to.equal('');
        expect(written['news.x.controls.scrollStep']).to.equal(7);
    });

    it('writes a confirmation also if the value is unchanged', async () => {
        await library.writedp('a', false, genericStateObjects.scrollForward);
        delete written.a;
        await library.writedp('a', false, genericStateObjects.scrollForward);
        expect(written).to.not.have.property('a');
        await library.writedp('a', false, genericStateObjects.scrollForward, true, false, false, true);
        expect(written.a).to.equal(false);
    });
});

describe('scrollTo', () => {
    it('rotates, wraps and limits', () => {
        expect(scrollTo([0, 1, 2, 3], 3, 2)).to.deep.equal({ items: [3, 0], position: 3 });
        expect(scrollTo([0, 1, 2, 3], -1, 2)).to.deep.equal({ items: [3, 0], position: 3 });
        expect(scrollTo([0, 1, 2], 4, 9)).to.deep.equal({ items: [1, 2, 0], position: 1 });
        expect(scrollTo([], 4, 9)).to.deep.equal({ items: [], position: 0 });
    });
});
