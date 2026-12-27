export function expectCodexModel(spawn, model) {
    expect(spawn).toHaveBeenCalled();
    for (const [, args] of spawn.mock.calls) {
        expect(args.filter(arg => arg === '--model' || arg.startsWith('--model='))).toEqual(['--model']);
        expect(args[args.indexOf('--model') + 1]).toBe(model);
    }
}
