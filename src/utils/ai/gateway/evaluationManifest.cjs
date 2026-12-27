const {z}=require('zod');
const label = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/);
const mode = z.enum(['boundary','differential','property']);
const scalar = z.union([z.string().max(2048),z.boolean(),z.null(),z.number(),
    z.strictObject({number:z.enum(['-0','NaN','Infinity','-Infinity'])})]);
const limit = 1024;
const file = z.string().max(512).regex(/^\/[\w./-]+\.[cm]?[jt]s$/).refine(value=>
    !value.slice(1).split('/').some(part=>['','..','.','node_modules','dist','.git'].includes(part)));
const manifest = z.strictObject({
    version:z.literal(1),path:file,symbol:z.string().regex(/^[A-Za-z_$][\w$]*$/),
    seed:z.int().min(1).max(4294967295),source:label,
    criteria:z.array(z.strictObject({name:label, kind:mode,
        cases:z.array(z.tuple([z.array(scalar).max(8),scalar])).min(1).max(limit),
    })).min(1).max(16),
}).refine(c=>new Set(c.criteria.map(row=>row.name)).size===c.criteria.length &&
    c.criteria.reduce((n,row)=>n+row.cases.length,0)<=limit);

const maxBytes=512*1024;
module.exports={label,mode,limit,manifest,maxBytes};
