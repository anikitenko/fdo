export type Environment = 'staging' | 'production';
export type ServiceStatus = {environment: Environment; mode: 'demo'; services: {name: string; status: string}[]};
export function readEnvironment(value: unknown): Environment {
    if (value !== 'staging' && value !== 'production') throw new Error('Choose staging or production.');
    return value;
}
// Replace this adapter when integrating a real service. No network or credentials are used here.
export async function loadServiceStatus(environment: Environment): Promise<ServiceStatus> {
    const selected = readEnvironment(environment);
    return {environment: selected, mode: 'demo', services: [
        {name: 'API', status: 'Healthy'}, {name: 'Worker', status: selected === 'production' ? 'Healthy' : 'Maintenance'},
    ]};
}
